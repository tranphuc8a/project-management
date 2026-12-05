import { useCallback, useMemo, type ReactNode } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button, Select, Typography } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, ExecutionStateDto } from '@dwp/contracts';
import {
  cancelExecution,
  executionKeys,
  getExecutionQueue,
  listExecutions,
} from '../../api/executions';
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
  type FilterChip,
} from '../../design-system';
import { useT, describeError } from '../../i18n';
import { ALL_STATES, stateOptionLabel } from './execution-state';
import { matchesExecutionQuery } from './execution-list-model';
import { useExecutionFields } from './execution-fields';
import './executions.css';

const POLL_DISCONNECTED_MS = 3000;
const POLL_CONNECTED_MS = 15_000;

function QueuePanel({
  projectName,
  pollMs,
  list,
}: {
  projectName: (id: string) => string;
  pollMs: number;
  list: ReturnType<typeof useListView>;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const queue = useQuery({
    queryKey: executionKeys.queue,
    queryFn: getExecutionQueue,
    refetchInterval: pollMs,
  });
  const cancel = useMutation({
    mutationFn: (execution: ExecutionDto) => cancelExecution(execution.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
    },
  });
  const running = queue.data?.running ?? [];
  const queued = queue.data?.queued ?? [];
  const items = useMemo(() => [...running, ...queued], [running, queued]);

  const { mutate: mutateCancel } = cancel;
  const cancellingId = cancel.isPending ? (cancel.variables?.id ?? null) : null;
  const fields = useExecutionFields({
    projectName,
    onCancel: mutateCancel,
    cancellingId,
  });
  // The queue follows the density; its columns are not user-customised (the history's are).
  const columns = useListColumns('executions.queue', fields, list.state.size);

  return (
    <section className="dwp-exec-section" aria-labelledby="queue-heading">
      <div className="dwp-exec-section-head">
        <Typography.Title level={2} id="queue-heading" className="dwp-exec-heading">
          {t('executions.queue.title')}
        </Typography.Title>
        {queue.data ? (
          <Typography.Text type="secondary" role="status">
            {t('executions.queue.summary', { running: running.length, queued: queued.length })}
          </Typography.Text>
        ) : null}
      </div>
      {cancel.isError ? (
        <InlineError
          title={t('executions.queue.cancelFailed')}
          description={describeError(cancel.error).description}
        />
      ) : null}
      {queue.isPending ? (
        <LoadingState label={t('executions.queue.loading')} />
      ) : queue.isError ? (
        <ErrorState
          title={t('executions.queue.error')}
          description={describeError(queue.error).description}
          onRetry={() => void queue.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title={t('executions.queue.empty')}
          description={t('executions.queue.emptyHint')}
        />
      ) : (
        <ListView
          items={items}
          getKey={(execution) => execution.id}
          mode={list.mode}
          size={list.state.size}
          label={t('executions.queue.title')}
          fields={columns}
          virtualize={false}
        />
      )}
    </section>
  );
}

export function ExecutionsScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const queryClient = useQueryClient();
  const status = useRealtimeStatus();
  const pollMs = status === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;
  const list = useListView('executions', { mode: 'detail' });
  const projectId = list.filter('projectId') || undefined;
  const state = (list.filter('state') || undefined) as ExecutionStateDto | undefined;
  const pageSize = list.state.pageSize;
  const offset = (list.state.page - 1) * pageSize;
  const search = list.state.search;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
  };
  useRealtimeTopic('executions', { onEvent: refresh, onResync: refresh });

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );
  const projectName = useCallback((id: string) => projectNames.get(id) ?? id, [projectNames]);

  const params = {
    ...(projectId ? { projectId } : {}),
    ...(state ? { state } : {}),
    limit: pageSize,
    offset,
  };
  const history = useQuery({
    queryKey: executionKeys.list(params),
    queryFn: () => listExecutions(params),
    placeholderData: keepPreviousData,
    refetchInterval: pollMs,
  });
  const loaded = history.data?.data;
  const rows = useMemo(
    () => (loaded ?? []).filter((item) => matchesExecutionQuery(item, search, projectName)),
    [loaded, search, projectName],
  );
  const hasNext = history.data
    ? history.data.nextCursor !== null || history.data.data.length >= pageSize
    : false;
  const filterCount = (projectId !== undefined ? 1 : 0) + (state !== undefined ? 1 : 0);
  const activeFilters = filterCount + (search.trim() === '' ? 0 : 1);

  const fields = useExecutionFields({ projectName });
  const columns = useListColumns('executions', fields, list.state.size);

  const clearFilters = () => {
    list.setSearch('');
    list.setFilters({ projectId: null, state: null });
  };
  const chips: FilterChip[] = [];
  if (projectId !== undefined) {
    chips.push({
      id: 'project',
      label: t('executions.chip.project', { value: projectName(projectId) }),
      onRemove: () => list.setFilter('projectId', null),
    });
  }
  if (state !== undefined) {
    chips.push({
      id: 'state',
      label: t('executions.chip.state', { value: stateOptionLabel(state) }),
      onRemove: () => list.setFilter('state', null),
    });
  }
  const field = (label: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{label}</span>
      {control}
    </div>
  );

  const showTools = !history.isPending && !history.isError;
  let body: ReactNode;
  if (history.isPending) {
    body = <LoadingState label={t('executions.history.loading')} />;
  } else if (history.isError) {
    body = (
      <ErrorState
        title={t('executions.history.error')}
        description={describeError(history.error).description}
        onRetry={() => void history.refetch()}
      />
    );
  } else if (rows.length === 0) {
    body =
      activeFilters > 0 ? (
        <EmptyState
          compact
          title={t('executions.history.filtered')}
          description={t('executions.history.filteredHint')}
          action={<Button onClick={clearFilters}>{t('executions.history.clear')}</Button>}
        />
      ) : offset > 0 ? (
        <EmptyState compact title={t('executions.history.pastEnd')} />
      ) : (
        <EmptyState
          compact
          title={t('executions.history.none')}
          description={t('executions.history.noneHint')}
        />
      );
  } else {
    body = (
      <ListView
        items={rows}
        getKey={(execution) => execution.id}
        mode={list.mode}
        size={list.state.size}
        label={t('executions.history.list')}
        fields={columns}
        virtualize={false}
      />
    );
  }

  return (
    <>
      <PageActions>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={history.isFetching && !history.isPending}
          onClick={refresh}
        >
          {t('executions.refresh')}
        </Button>
      </PageActions>
      {showTools && loaded ? (
        <PageSummary>
          <span role="status">
            {t('executions.history.pager')}: {loaded.length}
          </span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('executions.tray.label')} count={activeFilters} stateKey="executions">
          <ListTools
            label={t('executions.history.toolsLabel')}
            search={{
              value: search,
              onChange: list.setSearch,
              label: t('executions.search.label'),
              placeholder: t('executions.search.placeholder'),
            }}
            onReset={clearFilters}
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
                  t('executions.filter.project'),
                  <Select
                    allowClear
                    placeholder={t('executions.filter.project')}
                    aria-label={t('executions.filter.projectAria')}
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
                {field(
                  t('executions.filter.state'),
                  <Select
                    allowClear
                    placeholder={t('executions.filter.state')}
                    aria-label={t('executions.filter.stateAria')}
                    value={state}
                    options={ALL_STATES.map((value) => ({
                      value,
                      label: stateOptionLabel(value),
                    }))}
                    onChange={(value: ExecutionStateDto | undefined) =>
                      list.setFilter('state', value ?? null)
                    }
                  />,
                )}
              </>
            }
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools ? (
            <ListPagination
              label={t('executions.history.pager')}
              page={list.state.page}
              pageSize={pageSize}
              hasMore={hasNext}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad dwp-exec-stack">
          <QueuePanel projectName={projectName} pollMs={pollMs} list={list} />
          <section className="dwp-exec-section" aria-labelledby="history-heading">
            <Typography.Title level={2} id="history-heading" className="dwp-exec-heading">
              {t('executions.history.title')}
            </Typography.Title>
            {body}
          </section>
        </div>
      </ListRegion>
    </>
  );
}
