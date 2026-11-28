import { useMemo, useState } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Modal,
  Select,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKFLOWS_TOPIC } from '@dwp/contracts';
import type { WorkflowDto, WorkflowRunDto, WorkflowRunStateDto } from '@dwp/contracts';
import {
  deleteWorkflow,
  listWorkflowRuns,
  listWorkflows,
  runWorkflow,
  workflowKeys,
} from '../../api/workflows';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import {
  EmptyState,
  ErrorState,
  InlineError,
  ListPagination,
  ListToolbar,
  ListView,
  LoadingState,
  useListView,
  usePagedItems,
} from '../../design-system';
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

function runColumns(): TableColumnsType<WorkflowRunDto> {
  return [
    {
      title: 'Workflow',
      key: 'workflow',
      render: (_value, run) => (
        <Button
          type="link"
          className="dwp-exec-link"
          onClick={() => navigateTo(workflowRunPath(run.id))}
        >
          {run.workflowName}
          <span className="dwp-visually-hidden"> — xem run {run.id}</span>
        </Button>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'state',
      width: 150,
      render: (_value, run) => <StateBadge display={runStateDisplay(run.state)} />,
    },
    {
      title: 'Xếp hàng',
      key: 'queuedAt',
      width: 160,
      render: (_value, run) => formatTimestamp(run.queuedAt),
    },
    {
      title: 'Thời lượng',
      key: 'duration',
      width: 100,
      render: (_value, run) =>
        run.startedAt !== null && run.endedAt !== null
          ? formatDuration(run.endedAt - run.startedAt)
          : '—',
    },
    {
      title: 'Kích hoạt',
      key: 'trigger',
      width: 120,
      responsive: ['lg'],
      render: (_value, run) => triggerLabel(run.trigger),
    },
  ];
}

function RunsHistory({ workflows }: { workflows: readonly WorkflowDto[] }) {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const list = useListView('workflows.runs', { mode: 'list' }, { url: false });
  const workflowId = list.filter('workflowId') || undefined;
  const state = (list.filter('state') || undefined) as WorkflowRunStateDto | undefined;
  const pageSize = list.state.pageSize;
  const offset = (list.state.page - 1) * pageSize;
  const params = {
    ...(workflowId ? { workflowId } : {}),
    ...(state ? { state } : {}),
    limit: pageSize,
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
    ? runs.data.nextCursor !== null || runs.data.data.length >= pageSize
    : false;
  const filtered = workflowId !== undefined || state !== undefined;

  return (
    <section className="dwp-exec-panel" aria-labelledby="runs-heading">
      <Typography.Title level={2} id="runs-heading" className="dwp-exec-heading">
        Lịch sử run
      </Typography.Title>
      <ListToolbar
        label="lịch sử run"
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
        onReset={list.reset}
        activeFilters={list.activeFilters}
        filters={
          <>
            <Select
              allowClear
              placeholder="Workflow"
              aria-label="Lọc run theo workflow"
              className="dwp-projects-select"
              value={workflowId}
              options={workflows.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(value: string | undefined) => list.setFilter('workflowId', value ?? null)}
            />
            <Select
              allowClear
              placeholder="Trạng thái"
              aria-label="Lọc run theo trạng thái"
              className="dwp-projects-select"
              value={state}
              options={RUN_STATES.map((value) => ({ value, label: runStateDisplay(value).label }))}
              onChange={(value: WorkflowRunStateDto | undefined) =>
                list.setFilter('state', value ?? null)
              }
            />
          </>
        }
        actions={
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={runs.isFetching && !runs.isPending}
            onClick={() => void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists })}
          >
            Làm mới run
          </Button>
        }
      />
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
            action={<Button onClick={list.reset}>Xóa bộ lọc</Button>}
          />
        ) : (
          <EmptyState
            compact
            title="Chưa có run nào"
            description="Chạy một workflow để thấy lịch sử ở đây."
          />
        )
      ) : (
        <ListView
          items={rows}
          getKey={(run) => run.id}
          mode={list.mode}
          size={list.state.size}
          label="Lịch sử run workflow"
          rowClassName="dwp-exec-row"
          columns={runColumns()}
          renderRow={(run) => (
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
          )}
        />
      )}
      {!runs.isPending && !runs.isError ? (
        <ListPagination
          label="lịch sử run"
          page={list.state.page}
          pageSize={pageSize}
          hasMore={hasNext}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      ) : null}
    </section>
  );
}

/** `/workflows`: workflow list (template flag, filters) and the run history. */
export function WorkflowsScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const list = useListView('workflows', { mode: 'list', filters: { templates: 'all' } });
  const templates = (list.filter('templates') || 'all') as TemplateFilter;
  const projectId = list.filter('projectId') || undefined;
  const [deleting, setDeleting] = useState<WorkflowDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: workflowKeys.all });
  useRealtimeTopic(WORKFLOWS_TOPIC, { onEvent: refresh, onResync: refresh });

  const params = {
    ...(templates === 'all' ? {} : { templates: templates === 'templates' }),
    ...(projectId ? { projectId } : {}),
  };
  const query = useQuery({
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
  const filtered =
    templates !== 'all' || projectId !== undefined || list.state.search.trim() !== '';
  const loaded = useMemo(() => query.data ?? [], [query.data]);
  const needle = list.state.search.trim().toLowerCase();
  const workflows = useMemo(
    () =>
      needle === ''
        ? loaded
        : loaded.filter((item) =>
            `${item.name} ${item.description}`.toLowerCase().includes(needle),
          ),
    [loaded, needle],
  );
  const paged = usePagedItems(workflows, list, query.isSuccess);
  const projectLabel = (workflow: WorkflowDto) =>
    workflow.projectId ? (projectNames.get(workflow.projectId) ?? workflow.projectId) : 'không gắn';

  const actionsOf = (workflow: WorkflowDto) => (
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
  );
  const nameOf = (workflow: WorkflowDto) => (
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
  );
  const columns: TableColumnsType<WorkflowDto> = [
    {
      title: 'Workflow',
      key: 'name',
      render: (_value, workflow) => (
        <div className="dwp-exec-row-main">
          {nameOf(workflow)}
          {workflow.description ? (
            <Typography.Text type="secondary" className="dwp-wf-description">
              {workflow.description}
            </Typography.Text>
          ) : null}
        </div>
      ),
    },
    {
      title: 'Node',
      key: 'nodes',
      width: 70,
      render: (_value, workflow) => workflow.definition.nodes.length,
    },
    {
      title: 'Project',
      key: 'project',
      width: 150,
      render: (_value, workflow) => projectLabel(workflow),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 230,
      render: (_value, workflow) => actionsOf(workflow),
    },
  ];

  return (
    <div className="dwp-projects-screen">
      <ListToolbar
        label="workflow"
        search={{
          value: list.state.search,
          onChange: list.setSearch,
          label: 'Tìm workflow',
          placeholder: 'Tìm theo tên hoặc mô tả…',
        }}
        onReset={list.reset}
        activeFilters={list.activeFilters}
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
        filters={
          <>
            <Select<TemplateFilter>
              aria-label="Lọc workflow theo loại"
              className="dwp-projects-select"
              value={templates}
              options={[
                { value: 'all', label: 'Tất cả workflow' },
                { value: 'templates', label: 'Chỉ template' },
                { value: 'plain', label: 'Không phải template' },
              ]}
              onChange={(value) => list.setFilter('templates', value)}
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
              onChange={(value: string | undefined) => list.setFilter('projectId', value ?? null)}
            />
          </>
        }
        actions={
          <>
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={() => navigateTo('/workflows/new')}
            >
              Tạo workflow
            </Button>
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              loading={query.isFetching && !query.isPending}
              onClick={refresh}
            >
              Làm mới
            </Button>
          </>
        }
      />

      <section className="dwp-exec-panel" aria-labelledby="workflows-heading">
        <Typography.Title level={2} id="workflows-heading" className="dwp-exec-heading">
          Danh sách workflow
        </Typography.Title>
        {failure ? (
          <InlineError title="Không chạy được workflow" description={failure.description} />
        ) : null}
        {query.isPending ? (
          <LoadingState label="Đang tải workflow" />
        ) : query.isError ? (
          <ErrorState
            title="Không tải được danh sách workflow"
            description={query.error.message}
            onRetry={() => void query.refetch()}
          />
        ) : workflows.length === 0 ? (
          filtered ? (
            <EmptyState
              compact
              title="Không có workflow khớp bộ lọc"
              action={<Button onClick={list.reset}>Xóa bộ lọc</Button>}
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
          <>
            <ListView
              items={paged.items}
              getKey={(workflow) => workflow.id}
              mode={list.mode}
              size={list.state.size}
              label="Danh sách workflow"
              rowClassName="dwp-exec-row"
              columns={columns}
              renderRow={(workflow) => (
                <>
                  <div className="dwp-exec-row-main">
                    {nameOf(workflow)}
                    {workflow.description ? (
                      <Typography.Text type="secondary" className="dwp-wf-description">
                        {workflow.description}
                      </Typography.Text>
                    ) : null}
                    <div className="dwp-exec-row-meta">
                      <span>{workflow.definition.nodes.length} node</span>
                      <span>Project: {projectLabel(workflow)}</span>
                    </div>
                  </div>
                  {actionsOf(workflow)}
                </>
              )}
            />
            <ListPagination
              label="workflow"
              total={workflows.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          </>
        )}
      </section>

      <RunsHistory workflows={all.data ?? []} />

      {deleting ? (
        <DeleteWorkflowModal workflow={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </div>
  );
}
