import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Modal, Select, Typography } from 'antd';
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
import {
  EmptyState,
  ErrorState,
  InlineError,
  ListPagination,
  ListRegion,
  ListTools,
  ListView,
  LoadingState,
  PageActions,
  PageSummary,
  PageTray,
  useListColumns,
  useListView,
  usePageKind,
  usePagedItems,
  type FilterChip,
} from '../../design-system';
import { errorText, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { useRunFields, useWorkflowFields } from './workflow-fields';
import { matchesWorkflowQuery } from './workflow-list-model';
import {
  describeWorkflowError,
  RUN_STATES,
  runStateDisplay,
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
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteWorkflow(workflow.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workflowKeys.all });
      void message.success(t('workflows.delete.done', { name: workflow.name }));
      onClose();
    },
  });
  const failure = remove.isError ? describeWorkflowError(remove.error) : null;
  return (
    <Modal
      open
      title={t('workflows.delete.title', { name: workflow.name })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            {t('workflows.delete.cancel')}
          </Button>
          <Button
            danger
            type="primary"
            aria-busy={remove.isPending}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {t('workflows.delete.confirm')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('workflows.delete.lead')}
        <strong>{t('workflows.delete.strong')}</strong>
        {t('workflows.delete.rest', { n: workflow.definition.nodes.length })}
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

/** `/workflows`: workflow list (template flag, filters) and the run history. */
export function WorkflowsScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const list = useListView('workflows', { mode: 'detail', filters: { templates: 'all' } });
  const runList = useListView('workflows.runs', { mode: 'detail' }, { url: false });
  const templates = (list.filter('templates') || 'all') as TemplateFilter;
  const projectId = list.filter('projectId') || undefined;
  const runWorkflowId = runList.filter('workflowId') || undefined;
  const runState = (runList.filter('state') || undefined) as WorkflowRunStateDto | undefined;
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
    // Keep the rows (and the tools row with its open dialog) while a filter reloads the list.
    placeholderData: keepPreviousData,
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
  const { mutate: mutateRun } = run;
  const failure = run.isError ? describeWorkflowError(run.error) : null;
  const search = list.state.search;
  const loaded = useMemo(() => query.data ?? [], [query.data]);
  const workflows = useMemo(
    () => loaded.filter((item) => matchesWorkflowQuery(item, search)),
    [loaded, search],
  );
  const paged = usePagedItems(workflows, list, query.isSuccess);
  const projectLabel = useCallback(
    (workflow: WorkflowDto) =>
      workflow.projectId
        ? (projectNames.get(workflow.projectId) ?? workflow.projectId)
        : t('workflows.projectNone'),
    [projectNames, t],
  );

  const fields = useWorkflowFields({
    projectLabel,
    onRun: mutateRun,
    onDelete: setDeleting,
    runningId: run.isPending ? (run.variables?.id ?? null) : null,
  });
  const columns = useListColumns('workflows', fields, list.state.size);
  const runFields = useRunFields();
  // The run history follows the density; its columns are not user-customised.
  const runColumns = useListColumns('workflows.runs', runFields, list.state.size);

  // --- run history query ------------------------------------------------------------------
  const runPageSize = runList.state.pageSize;
  const runParams = {
    ...(runWorkflowId ? { workflowId: runWorkflowId } : {}),
    ...(runState ? { state: runState } : {}),
    limit: runPageSize,
    offset: (runList.state.page - 1) * runPageSize,
  };
  const runs = useQuery({
    queryKey: workflowKeys.runList(runParams),
    queryFn: () => listWorkflowRuns(runParams),
    placeholderData: keepPreviousData,
    refetchInterval: connected ? 15_000 : 3000,
  });
  const runRows = runs.data?.data ?? [];
  const runHasNext = runs.data
    ? runs.data.nextCursor !== null || runs.data.data.length >= runPageSize
    : false;
  const runFiltered = runWorkflowId !== undefined || runState !== undefined;

  const workflowFilterCount = (templates !== 'all' ? 1 : 0) + (projectId !== undefined ? 1 : 0);
  const runFilterCount = (runWorkflowId !== undefined ? 1 : 0) + (runState !== undefined ? 1 : 0);
  const filterCount = workflowFilterCount + runFilterCount;
  const activeFilters = filterCount + (search.trim() === '' ? 0 : 1);
  const filtered = workflowFilterCount > 0 || search.trim() !== '';

  const clearWorkflowFilters = () => {
    list.setSearch('');
    list.setFilters({ templates: null, projectId: null });
  };
  const clearRunFilters = () => runList.setFilters({ workflowId: null, state: null });
  const clearAll = () => {
    clearWorkflowFilters();
    clearRunFilters();
  };

  const chips: FilterChip[] = [];
  if (templates !== 'all') {
    chips.push({
      id: 'templates',
      label: t(templates === 'templates' ? 'workflows.chip.templates' : 'workflows.chip.plain'),
      onRemove: () => list.setFilter('templates', null),
    });
  }
  if (projectId !== undefined) {
    chips.push({
      id: 'project',
      label: t('workflows.chip.project', { value: projectNames.get(projectId) ?? projectId }),
      onRemove: () => list.setFilter('projectId', null),
    });
  }
  if (runWorkflowId !== undefined) {
    const name = (all.data ?? []).find((item) => item.id === runWorkflowId)?.name ?? runWorkflowId;
    chips.push({
      id: 'runWorkflow',
      label: t('workflows.chip.runWorkflow', { value: name }),
      onRemove: () => runList.setFilter('workflowId', null),
    });
  }
  if (runState !== undefined) {
    chips.push({
      id: 'runState',
      label: t('workflows.chip.runState', { value: runStateDisplay(runState).label }),
      onRemove: () => runList.setFilter('state', null),
    });
  }
  const field = (label: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{label}</span>
      {control}
    </div>
  );

  let body: ReactNode;
  if (query.isPending) {
    body = <LoadingState label={t('workflows.list.loading')} />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title={t('workflows.list.error')}
        description={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (workflows.length === 0) {
    body = filtered ? (
      <EmptyState
        compact
        title={t('workflows.list.filtered')}
        action={<Button onClick={clearWorkflowFilters}>{t('workflows.list.clear')}</Button>}
      />
    ) : (
      <EmptyState
        compact
        title={t('workflows.list.none')}
        description={t('workflows.list.noneHint')}
        action={
          <Button type="primary" onClick={() => navigateTo('/workflows/new')}>
            {t('workflows.list.createFirst')}
          </Button>
        }
      />
    );
  } else {
    body = (
      <ListView
        items={paged.items}
        getKey={(workflow) => workflow.id}
        mode={list.mode}
        size={list.state.size}
        label={t('workflows.list.title')}
        fields={columns}
        virtualize={false}
      />
    );
  }

  let runBody: ReactNode;
  if (runs.isPending) {
    runBody = <LoadingState label={t('workflows.runs.loading')} />;
  } else if (runs.isError) {
    runBody = (
      <ErrorState
        title={t('workflows.runs.error')}
        description={errorText(runs.error)}
        onRetry={() => void runs.refetch()}
      />
    );
  } else if (runRows.length === 0) {
    runBody = runFiltered ? (
      <EmptyState
        compact
        title={t('workflows.runs.filtered')}
        description={t('workflows.runs.filteredHint')}
        action={<Button onClick={clearRunFilters}>{t('workflows.list.clear')}</Button>}
      />
    ) : (
      <EmptyState
        compact
        title={t('workflows.runs.none')}
        description={t('workflows.runs.noneHint')}
      />
    );
  } else {
    runBody = (
      <ListView
        items={runRows}
        getKey={(item) => item.id}
        mode={list.mode}
        size={list.state.size}
        label={t('workflows.runs.list')}
        fields={runColumns}
        virtualize={false}
      />
    );
  }

  const showTools = !query.isPending && !query.isError;
  return (
    <>
      <PageActions>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={query.isFetching && !query.isPending}
          onClick={refresh}
        >
          {t('workflows.refresh')}
        </Button>
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/workflows/new')}
        >
          {t('workflows.create')}
        </Button>
      </PageActions>
      {showTools ? (
        <PageSummary>
          <span role="status">
            {filtered
              ? t('workflows.summary.filtered', { shown: workflows.length, total: loaded.length })
              : t('workflows.summary.count', { n: loaded.length })}
          </span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('workflows.tray.label')} count={activeFilters} stateKey="workflows">
          <ListTools
            label={t('workflows.list.toolsLabel')}
            search={{
              value: search,
              onChange: list.setSearch,
              label: t('workflows.search.label'),
              placeholder: t('workflows.search.placeholder'),
            }}
            onReset={clearAll}
            activeFilters={activeFilters}
            filterCount={filterCount}
            chips={chips}
            mode={list.state.mode}
            effectiveMode={list.mode}
            onModeChange={list.setMode}
            size={list.state.size}
            onSizeChange={list.setSize}
            columns={columns}
            onResetDisplay={() => {
              list.setSize(list.defaults.size);
              columns.reset();
            }}
            filters={
              <>
                {field(
                  t('workflows.filter.type'),
                  <Select<TemplateFilter>
                    aria-label={t('workflows.filter.typeAria')}
                    value={templates}
                    options={[
                      { value: 'all', label: t('workflows.type.all') },
                      { value: 'templates', label: t('workflows.type.templates') },
                      { value: 'plain', label: t('workflows.type.plain') },
                    ]}
                    onChange={(value) => list.setFilter('templates', value)}
                  />,
                )}
                {field(
                  t('workflows.filter.project'),
                  <Select
                    allowClear
                    placeholder={t('workflows.filter.project')}
                    aria-label={t('workflows.filter.projectAria')}
                    value={projectId}
                    options={(projects.data?.data ?? []).map((project) => ({
                      value: project.id,
                      label: project.name,
                    }))}
                    onChange={(value: string | undefined) =>
                      list.setFilter('projectId', value ?? null)
                    }
                  />,
                )}
                <div
                  className="dwp-wf-filter-group"
                  role="group"
                  aria-label={t('workflows.filter.runs')}
                >
                  <Typography.Text strong>{t('workflows.filter.runs')}</Typography.Text>
                  {field(
                    t('workflows.filter.runWorkflow'),
                    <Select
                      allowClear
                      placeholder={t('workflows.filter.runWorkflow')}
                      aria-label={t('workflows.filter.runWorkflowAria')}
                      value={runWorkflowId}
                      options={(all.data ?? []).map((item) => ({
                        value: item.id,
                        label: item.name,
                      }))}
                      onChange={(value: string | undefined) =>
                        runList.setFilter('workflowId', value ?? null)
                      }
                    />,
                  )}
                  {field(
                    t('workflows.filter.runState'),
                    <Select
                      allowClear
                      placeholder={t('workflows.filter.runState')}
                      aria-label={t('workflows.filter.runStateAria')}
                      value={runState}
                      options={RUN_STATES.map((value) => ({
                        value,
                        label: runStateDisplay(value).label,
                      }))}
                      onChange={(value: WorkflowRunStateDto | undefined) =>
                        runList.setFilter('state', value ?? null)
                      }
                    />,
                  )}
                </div>
              </>
            }
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools && workflows.length > 0 ? (
            <ListPagination
              label={t('workflows.list.pager')}
              total={workflows.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad dwp-wf-stack">
          <section className="dwp-wf-section" aria-labelledby="workflows-heading">
            <Typography.Title level={2} id="workflows-heading" className="dwp-exec-heading">
              {t('workflows.list.title')}
            </Typography.Title>
            {failure ? (
              <InlineError title={t('workflows.runFailed')} description={failure.description} />
            ) : null}
            {body}
          </section>
          <section className="dwp-wf-section" aria-labelledby="runs-heading">
            <Typography.Title level={2} id="runs-heading" className="dwp-exec-heading">
              {t('workflows.runs.title')}
            </Typography.Title>
            {runBody}
            {!runs.isPending && !runs.isError ? (
              <ListPagination
                label={t('workflows.runs.pager')}
                page={runList.state.page}
                pageSize={runPageSize}
                hasMore={runHasNext}
                onPageChange={runList.setPage}
                onPageSizeChange={runList.setPageSize}
              />
            ) : null}
          </section>
        </div>
      </ListRegion>
      {deleting ? (
        <DeleteWorkflowModal workflow={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </>
  );
}
