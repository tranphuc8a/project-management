import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  BranchesOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
} from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Descriptions, Modal, Radio, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto } from '@dwp/contracts';
import { deleteProjectRecord, getProject, listActions, projectKeys } from '../../api/projects';
import { ApiClientError } from '../../api/client';
import { executionKeys, executionLogUrl, type ActionDto } from '../../api/executions';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { ActionsPanel } from '../actions/ActionsPanel';
import { isActiveState, isTerminalState, stateLabel } from '../executions/execution-state';
import { OutputViewer } from '../executions/OutputViewer';
import { StopExecutionButton } from '../executions/StopExecutionButton';
import { useExecutionOutput } from '../executions/useExecutionOutput';
import {
  useExecutionState,
  useProjectActiveExecutions,
  useProjectExecution,
  useStopExecution,
  type ProjectExecutionControls,
} from './executions';
import { executionChoices, resolveSelectedId, type ExecutionChoice } from './project-executions';
import { ExecutionStatus } from './ExecutionStatus';
import { DuplicateProjectModal } from './DuplicateProjectModal';
import { ProjectEditDrawer } from './ProjectEditDrawer';
import { ProjectModulesPanel } from './ProjectModulesPanel';
import './projects.css';

function ExecutionPanel({
  controls,
  actions,
  active,
}: {
  controls: ProjectExecutionControls;
  actions: ActionDto[];
  active: readonly ExecutionDto[];
}) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ExecutionChoice | undefined>();
  const trackedId = controls.tracked?.executionId;
  const trackedAction = actions.find((action) => action.id === controls.tracked?.actionId);
  // A run started from this screen takes over the panel.
  useEffect(() => setPicked(undefined), [trackedId]);
  const pickedState = useExecutionState(picked?.id).execution?.state;

  const choices = useMemo(
    () =>
      executionChoices(
        active,
        trackedId && controls.execution
          ? {
              id: trackedId,
              actionName: trackedAction?.name ?? controls.execution.actionName,
              state: controls.execution.state,
            }
          : undefined,
        picked && { ...picked, state: pickedState ?? picked.state },
      ),
    [active, trackedId, trackedAction, controls.execution, picked, pickedState],
  );
  const executionId = resolveSelectedId(choices, picked?.id, trackedId);
  const { execution: selected, lost } = useExecutionState(executionId);
  const execution = lost ? undefined : selected;
  const live = isActiveState(execution?.state);
  const stop = useStopExecution();
  const { output, loading, error, reload } = useExecutionOutput(executionId, live, () => {
    if (executionId) {
      void queryClient.invalidateQueries({ queryKey: executionKeys.state(executionId) });
    }
  });

  return (
    <section className="dwp-project-panel" aria-labelledby="execution-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="execution-heading" className="dwp-project-section-title">
          Thực thi
        </Typography.Title>
        {execution ? <ExecutionStatus state={execution.state} /> : null}
        {execution ? (
          <Typography.Text type="secondary">{execution.actionName}</Typography.Text>
        ) : null}
        {execution && live ? (
          <StopExecutionButton
            execution={execution}
            loading={stop.isPending}
            onStop={() => stop.mutate(execution.id)}
          >
            Stop
          </StopExecutionButton>
        ) : null}
        <span className="dwp-projects-toolbar-spacer" />
        {execution ? (
          <Button
            type="link"
            onClick={() => navigateTo(`/executions/${encodeURIComponent(execution.id)}`)}
          >
            Chi tiết &amp; lịch sử
          </Button>
        ) : null}
      </div>
      {choices.length > 1 ? (
        <div className="dwp-project-form-row">
          <Typography.Text id="execution-choice-label">Execution đang xem:</Typography.Text>
          <div role="group" aria-labelledby="execution-choice-label">
            <Radio.Group
              size="small"
              optionType="button"
              value={executionId}
              onChange={(event) =>
                setPicked(choices.find((choice) => choice.id === event.target.value))
              }
              options={choices.map((choice) => ({
                value: choice.id,
                label: `${choice.actionName} · ${stateLabel(choice.state)}`,
              }))}
            />
          </div>
        </div>
      ) : null}
      {stop.isError ? (
        <InlineError title="Không dừng được execution" description={stop.error.message} />
      ) : null}
      {lost ? (
        <InlineError
          title="Không đọc được execution"
          description="Execution không còn tồn tại hoặc backend không trả lời; xem lịch sử trong màn hình Executions."
        />
      ) : null}
      {execution ? (
        <>
          {isTerminalState(execution.state) ? (
            <Typography.Text type="secondary" role="status">
              Kết thúc: {stateLabel(execution.state)}
              {execution.exitCode !== null ? ` · exit code ${execution.exitCode}` : ''}
              {execution.signal ? ` · tín hiệu ${execution.signal}` : ''}. Log được lưu và xem lại
              được trong màn hình Executions.
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary" role="status">
              {execution.state === 'queued'
                ? 'Đang chờ tới lượt chạy.'
                : 'Đang chạy; output cập nhật trực tiếp.'}
            </Typography.Text>
          )}
          <OutputViewer
            output={output}
            loading={loading}
            error={error}
            onRetry={reload}
            live={live}
            logUrl={executionLogUrl(execution.id)}
          />
        </>
      ) : lost ? null : (
        <Typography.Text type="secondary">
          Chưa có lần chạy nào. Chọn Run ở một action bên trên.
        </Typography.Text>
      )}
    </section>
  );
}

function ActionsAndExecution({
  projectId,
  workingDirectory,
  controls,
  actions,
  active,
}: {
  projectId: string;
  workingDirectory: string;
  controls: ProjectExecutionControls;
  actions: ActionDto[];
  active: ReturnType<typeof useProjectActiveExecutions>;
}) {
  return (
    <>
      <ActionsPanel
        projectId={projectId}
        projectWorkingDirectory={workingDirectory}
        controls={controls}
        actions={actions}
        activeByAction={active.byAction}
      />
      <ExecutionPanel controls={controls} actions={actions} active={active.executions} />
    </>
  );
}

export function ProjectDetailScreen({
  projectId,
  startEditing = false,
}: {
  projectId: string;
  /** Opens the edit panel on arrival (`/projects/:id?edit=1`, from the list menu). */
  startEditing?: boolean;
}) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(startEditing);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  // Owned here so the delete confirmation can see a running execution.
  const controls = useProjectExecution(projectId);
  const active = useProjectActiveExecutions(projectId);
  // Any queued/running execution of the project (not only the last one started here) blocks it.
  const anyRunning = controls.running || active.executions.length > 0;

  const project = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId),
  });
  const actions = useQuery({
    queryKey: projectKeys.actions(projectId),
    queryFn: () => listActions(projectId),
    enabled: project.isSuccess,
  });

  const remove = useMutation({
    mutationFn: () => deleteProjectRecord(projectId),
    onSuccess: async () => {
      setConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success('Đã xóa record project. File trong thư mục project vẫn còn nguyên.');
      navigateTo('/projects');
    },
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/projects')}
    >
      Quay lại danh sách
    </Button>
  );

  if (project.isPending) return <LoadingState label="Đang tải project" />;
  if (project.isError) {
    const missing = project.error instanceof ApiClientError && project.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState
            title="Không tìm thấy project"
            description="Project có thể đã bị xóa record."
          />
        ) : (
          <ErrorState
            title="Không tải được project"
            description={project.error.message}
            onRetry={() => void project.refetch()}
          />
        )}
      </div>
    );
  }

  const data = project.data;
  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<BranchesOutlined aria-hidden="true" />}
          onClick={() => navigateTo(`/repositories?project=${encodeURIComponent(data.id)}`)}
        >
          Mở repository
        </Button>
        <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setEditOpen(true)}>
          Chỉnh sửa
        </Button>
        <Button icon={<CopyOutlined aria-hidden="true" />} onClick={() => setDuplicateOpen(true)}>
          Nhân bản record
        </Button>
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          onClick={() => setConfirmOpen(true)}
        >
          Xóa record project
        </Button>
      </div>

      <section className="dwp-project-panel" aria-labelledby="project-heading">
        <Typography.Title level={2} id="project-heading" className="dwp-project-section-title">
          {data.name}
        </Typography.Title>
        <Descriptions
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            { key: 'description', label: 'Mô tả', children: data.description || '—' },
            { key: 'type', label: 'Loại project', children: data.projectType ?? '—' },
            { key: 'path', label: 'Đường dẫn', children: <code>{data.path}</code> },
            {
              key: 'cwd',
              label: 'Thư mục làm việc',
              children: <code>{data.workingDirectory}</code>,
            },
            { key: 'language', label: 'Ngôn ngữ', children: data.language ?? '—' },
            { key: 'framework', label: 'Framework', children: data.framework ?? '—' },
            { key: 'port', label: 'Cổng mặc định', children: data.defaultPort ?? '—' },
            {
              key: 'tags',
              label: 'Tags',
              children: data.tags.length ? data.tags.map((tag) => <Tag key={tag}>{tag}</Tag>) : '—',
            },
          ]}
        />
      </section>

      <ProjectModulesPanel project={data} />

      {actions.isPending ? (
        <LoadingState label="Đang tải actions" />
      ) : actions.isError ? (
        <InlineError
          title="Không tải được actions"
          description={actions.error.message}
          onRetry={() => void actions.refetch()}
        />
      ) : (
        <ActionsAndExecution
          projectId={projectId}
          workingDirectory={data.workingDirectory}
          controls={controls}
          actions={actions.data}
          active={active}
        />
      )}

      <ProjectEditDrawer project={data} open={editOpen} onClose={() => setEditOpen(false)} />
      {duplicateOpen ? (
        <DuplicateProjectModal project={data} onClose={() => setDuplicateOpen(false)} />
      ) : null}

      <Modal
        open={confirmOpen}
        title="Xóa record project?"
        okText="Xóa record"
        cancelText="Hủy"
        okButtonProps={{ danger: true, loading: remove.isPending, disabled: anyRunning }}
        onOk={() => remove.mutate()}
        onCancel={() => {
          setConfirmOpen(false);
          remove.reset();
        }}
      >
        <Typography.Paragraph>
          Record <strong>{data.name}</strong> cùng module và action đã lưu sẽ bị xóa khỏi portal.
        </Typography.Paragraph>
        <Typography.Paragraph>
          Thư mục và file tại <code>{data.path}</code> <strong>không bị xóa</strong>.
        </Typography.Paragraph>
        {anyRunning ? (
          <Alert
            type="warning"
            showIcon
            title="Đang có action chạy"
            description="Hãy Stop mọi action đang chạy hoặc chờ trước khi xóa record; nếu không tiến trình vẫn chạy mà không còn project nào để dừng nó."
          />
        ) : null}
        {remove.isError ? (
          <InlineError title="Không xóa được record" description={remove.error.message} />
        ) : null}
      </Modal>
    </div>
  );
}
