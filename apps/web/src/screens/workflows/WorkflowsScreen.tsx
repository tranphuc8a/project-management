import { useMemo, useState } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Modal, Select, Tag, Typography } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKFLOWS_TOPIC } from '@dwp/contracts';
import type { WorkflowDto, WorkflowRunStateDto } from '@dwp/contracts';
import {
  deleteWorkflow,
  listWorkflowRuns,
  listWorkflows,
  runWorkflow,
  workflowKeys,
} from '../../api/workflows';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { formatDuration, formatTimestamp } from '../executions/execution-state';
import { StateBadge } from '../workspaces/StateBadge';
import {
  describeWorkflowError,
  RUN_STATES,
  runStateDisplay,
  triggerLabel,
  workflowPath,
  workflowRunPath,
} from './workflow-model';
import '../executions/executions.css';
import '../projects/projects.css';
import './workflows.css';

const RUNS_PAGE_SIZE = 20;
type TemplateFilter = 'all' | 'templates' | 'plain';

function DeleteWorkflowModal({
  workflow,
  onClose,
}: {
  workflow: WorkflowDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteWorkflow(workflow.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workflowKeys.all });
      void message.success(`Đã xóa workflow ${workflow.name}.`);
      onClose();
    },
  });
  const failure = remove.isError ? describeWorkflowError(remove.error) : null;
  return (
    <Modal
      open
      title={`Xóa workflow ${workflow.name}?`}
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
            Xóa workflow
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        Chỉ <strong>định nghĩa workflow</strong> ({workflow.definition.nodes.length} node) bị xóa.
        Các run đã chạy hoặc đang chạy được giữ lại cùng bản chụp định nghĩa của chúng; run đang
        chạy không bị dừng.
      </Typography.Paragraph>
      {failure ? (
        <Alert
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

function RunsHistory({ workflows }: { workflows: readonly WorkflowDto[] }) {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const [workflowId, setWorkflowId] = useState<string | undefined>();
  const [state, setState] = useState<WorkflowRunStateDto | undefined>();
  const [offset, setOffset] = useState(0);
  const params = {
    ...(workflowId ? { workflowId } : {}),
    ...(state ? { state } : {}),
    limit: RUNS_PAGE_SIZE,
    offset,
  };
  const runs = useQuery({
    queryKey: workflowKeys.runList(params),
    queryFn: () => listWorkflowRuns(params),
    placeholderData: keepPreviousData,
    refetchInterval: connected ? 15_000 : 3000,
  });
  const rows = runs.data?.data ?? [];
  const hasNext = runs.data
    ? runs.data.nextCursor !== null || runs.data.data.length >= RUNS_PAGE_SIZE
    : false;
  const filtered = workflowId !== undefined || state !== undefined;
  const page = Math.floor(offset / RUNS_PAGE_SIZE) + 1;

  return (
    <section className="dwp-exec-panel" aria-labelledby="runs-heading">
      <Typography.Title level={2} id="runs-heading" className="dwp-exec-heading">
        Lịch sử run
      </Typography.Title>
      <div className="dwp-projects-toolbar">
        <Select
          allowClear
          placeholder="Workflow"
          aria-label="Lọc run theo workflow"
          className="dwp-projects-select"
          value={workflowId}
          options={workflows.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(value: string | undefined) => {
            setWorkflowId(value);
            setOffset(0);
          }}
        />
        <Select
          allowClear
          placeholder="Trạng thái"
          aria-label="Lọc run theo trạng thái"
          className="dwp-projects-select"
          value={state}
          options={RUN_STATES.map((value) => ({ value, label: runStateDisplay(value).label }))}
          onChange={(value: WorkflowRunStateDto | undefined) => {
            setState(value);
            setOffset(0);
          }}
        />
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={runs.isFetching && !runs.isPending}
          onClick={() => void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists })}
        >
          Làm mới run
        </Button>
      </div>
      {runs.isPending ? (
        <LoadingState label="Đang tải lịch sử run" />
      ) : runs.isError ? (
        <ErrorState
          title="Không tải được lịch sử run"
          description={runs.error.message}
          onRetry={() => void runs.refetch()}
        />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            compact
            title="Không có run khớp bộ lọc"
            description="Thử đổi workflow hoặc trạng thái."
            action={
              <Button
                onClick={() => {
                  setWorkflowId(undefined);
                  setState(undefined);
                  setOffset(0);
                }}
              >
                Xóa bộ lọc
              </Button>
            }
          />
        ) : (
          <EmptyState
            compact
            title="Chưa có run nào"
            description="Chạy một workflow để thấy lịch sử ở đây."
          />
        )
      ) : (
        <ul className="dwp-exec-list" aria-label="Lịch sử run workflow">
          {rows.map((run) => (
            <li key={run.id} className="dwp-exec-row">
              <div className="dwp-exec-row-main">
                <Button
                  type="link"
                  className="dwp-exec-link"
                  onClick={() => navigateTo(workflowRunPath(run.id))}
                >
                  {run.workflowName}
                  <span className="dwp-visually-hidden"> — xem run {run.id}</span>
                </Button>
                <div className="dwp-exec-row-meta">
                  <StateBadge display={runStateDisplay(run.state)} />
                  <span>{formatTimestamp(run.queuedAt)}</span>
                  <span>
                    {run.startedAt !== null && run.endedAt !== null
                      ? formatDuration(run.endedAt - run.startedAt)
                      : '—'}
                  </span>
                  <span>kích hoạt: {triggerLabel(run.trigger)}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!runs.isPending && !runs.isError && (offset > 0 || hasNext) ? (
        <nav className="dwp-exec-pager" aria-label="Phân trang lịch sử run">
          <Button
            disabled={offset === 0}
            onClick={() => setOffset((current) => Math.max(0, current - RUNS_PAGE_SIZE))}
          >
            Trang trước
          </Button>
          <Typography.Text type="secondary" role="status">
            Trang {page}
          </Typography.Text>
          <Button
            disabled={!hasNext}
            onClick={() => setOffset((current) => current + RUNS_PAGE_SIZE)}
          >
            Trang sau
          </Button>
        </nav>
      ) : null}
    </section>
  );
}

/** `/workflows`: workflow list (template flag, filters) and the run history. */
export function WorkflowsScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const [templates, setTemplates] = useState<TemplateFilter>('all');
  const [projectId, setProjectId] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<WorkflowDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: workflowKeys.all });
  useRealtimeTopic(WORKFLOWS_TOPIC, { onEvent: refresh, onResync: refresh });

  const params = {
    ...(templates === 'all' ? {} : { templates: templates === 'templates' }),
    ...(projectId ? { projectId } : {}),
  };
  const list = useQuery({
    queryKey: workflowKeys.list(params),
    queryFn: () => listWorkflows(params),
    refetchInterval: connected ? 30_000 : 5000,
  });
  const all = useQuery({
    queryKey: workflowKeys.list({}),
    queryFn: () => listWorkflows({}),
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );

  const run = useMutation({
    mutationFn: (workflow: WorkflowDto) => runWorkflow(workflow.id),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists });
      navigateTo(workflowRunPath(created.id));
    },
  });
  const failure = run.isError ? describeWorkflowError(run.error) : null;
  const filtered = templates !== 'all' || projectId !== undefined;
  const workflows = list.data ?? [];

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar">
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/workflows/new')}
        >
          Tạo workflow
        </Button>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={list.isFetching && !list.isPending}
          onClick={refresh}
        >
          Làm mới
        </Button>
      </div>

      <section className="dwp-exec-panel" aria-labelledby="workflows-heading">
        <Typography.Title level={2} id="workflows-heading" className="dwp-exec-heading">
          Danh sách workflow
        </Typography.Title>
        <div className="dwp-projects-toolbar">
          <Select<TemplateFilter>
            aria-label="Lọc workflow theo loại"
            className="dwp-projects-select"
            value={templates}
            options={[
              { value: 'all', label: 'Tất cả workflow' },
              { value: 'templates', label: 'Chỉ template' },
              { value: 'plain', label: 'Không phải template' },
            ]}
            onChange={setTemplates}
          />
          <Select
            allowClear
            placeholder="Project"
            aria-label="Lọc workflow theo project"
            className="dwp-projects-select"
            value={projectId}
            options={(projects.data?.data ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            onChange={(value: string | undefined) => setProjectId(value)}
          />
        </div>
        {failure ? (
          <InlineError title="Không chạy được workflow" description={failure.description} />
        ) : null}
        {list.isPending ? (
          <LoadingState label="Đang tải workflow" />
        ) : list.isError ? (
          <ErrorState
            title="Không tải được danh sách workflow"
            description={list.error.message}
            onRetry={() => void list.refetch()}
          />
        ) : workflows.length === 0 ? (
          filtered ? (
            <EmptyState
              compact
              title="Không có workflow khớp bộ lọc"
              action={
                <Button
                  onClick={() => {
                    setTemplates('all');
                    setProjectId(undefined);
                  }}
                >
                  Xóa bộ lọc
                </Button>
              }
            />
          ) : (
            <EmptyState
              compact
              title="Chưa có workflow nào"
              description="Workflow chạy chuỗi action hoặc script cục bộ có điều kiện, retry và phụ thuộc."
              action={
                <Button type="primary" onClick={() => navigateTo('/workflows/new')}>
                  Tạo workflow đầu tiên
                </Button>
              }
            />
          )
        ) : (
          <ul className="dwp-exec-list" aria-label="Danh sách workflow">
            {workflows.map((workflow) => (
              <li key={workflow.id} className="dwp-exec-row">
                <div className="dwp-exec-row-main">
                  <div className="dwp-project-title-row">
                    <Button
                      type="link"
                      className="dwp-exec-link"
                      onClick={() => navigateTo(workflowPath(workflow.id))}
                    >
                      {workflow.name}
                    </Button>
                    {workflow.isTemplate ? (
                      <Tag icon={<FileTextOutlined aria-hidden="true" />}>Template</Tag>
                    ) : null}
                  </div>
                  {workflow.description ? (
                    <Typography.Text type="secondary" className="dwp-wf-description">
                      {workflow.description}
                    </Typography.Text>
                  ) : null}
                  <div className="dwp-exec-row-meta">
                    <span>{workflow.definition.nodes.length} node</span>
                    <span>
                      Project:{' '}
                      {workflow.projectId
                        ? (projectNames.get(workflow.projectId) ?? workflow.projectId)
                        : 'không gắn'}
                    </span>
                  </div>
                </div>
                <div className="dwp-ws-actions">
                  <Button
                    type="primary"
                    icon={<CaretRightOutlined aria-hidden="true" />}
                    loading={run.isPending && run.variables?.id === workflow.id}
                    onClick={() => run.mutate(workflow)}
                  >
                    Chạy<span className="dwp-visually-hidden"> workflow {workflow.name}</span>
                  </Button>
                  <Button
                    icon={<EditOutlined aria-hidden="true" />}
                    aria-label={`Sửa workflow ${workflow.name}`}
                    onClick={() => navigateTo(workflowPath(workflow.id))}
                  />
                  <Button
                    danger
                    icon={<DeleteOutlined aria-hidden="true" />}
                    aria-label={`Xóa workflow ${workflow.name}`}
                    onClick={() => setDeleting(workflow)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RunsHistory workflows={all.data ?? []} />

      {deleting ? (
        <DeleteWorkflowModal workflow={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </div>
  );
}
