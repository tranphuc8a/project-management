import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Radio, Switch, Typography } from 'antd';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProcessDto, ProcessScope } from '@dwp/contracts';
import { listProcesses, processKeys } from '../../api/processes';
import { listProjects, projectKeys } from '../../api/projects';
import {
  EmptyState,
  ErrorState,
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
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { formatTime, useT, describeError } from '../../i18n';
import {
  arrangeProcesses,
  countByStatus,
  filterByStatus,
  matchesProcessQuery,
  processStatusLabel,
  PROCESS_STATUSES,
  type StatusFilter,
} from './process-model';
import { useProcessFields } from './process-fields';
import { ProcessDetailDrawer } from './ProcessDetailDrawer';
import { StopProcessDialog } from './StopProcessDialog';
import './processes.css';

export const PROCESS_LIST_LIMIT = 500;
export const PROCESS_POLL_MS = 5000;

const listDefaults = {
  mode: 'detail',
  filters: { scope: 'portal', status: 'all' },
} as const;

/** Processes the portal manages, plus (on request) every process of the machine. */
export function ProcessesScreen({ initialPid }: { initialPid?: number | undefined }) {
  usePageKind('workbench');
  const { t } = useT();
  const queryClient = useQueryClient();
  const narrow = useNarrowViewport();
  const list = useListView('processes', listDefaults);
  const scope: ProcessScope = list.filter('scope') === 'all' ? 'all' : 'portal';
  const status = (list.filter('status') || 'all') as StatusFilter;
  const search = list.state.search;
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [auto, setAuto] = useState(true);
  const [selectedPid, setSelectedPid] = useState<number | null>(initialPid ?? null);
  const [stopTarget, setStopTarget] = useState<ProcessDto | null>(null);
  const pollMs = auto ? PROCESS_POLL_MS : false;

  const data = useQuery({
    queryKey: processKeys.list({ scope, query: debouncedSearch, limit: PROCESS_LIST_LIMIT }),
    queryFn: () => listProcesses({ scope, query: debouncedSearch, limit: PROCESS_LIST_LIMIT }),
    placeholderData: keepPreviousData,
    refetchInterval: pollMs,
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );
  const projectName = useCallback((id: string) => projectNames.get(id) ?? id, [projectNames]);

  // Typing filters the loaded rows at once; the debounced query then refreshes them from the server.
  const matching = useMemo(
    () =>
      (data.data?.processes ?? []).filter((item) => matchesProcessQuery(item, search, projectName)),
    [data.data, search, projectName],
  );
  const counts = useMemo(() => countByStatus(matching), [matching]);
  const rows = useMemo(
    () => arrangeProcesses(filterByStatus(matching, status)),
    [matching, status],
  );
  const paged = usePagedItems(rows, list, data.data !== undefined);

  const onOpen = useCallback((item: ProcessDto) => setSelectedPid(item.pid), []);
  const fields = useProcessFields({ projectName, onOpen, onStop: setStopTarget });
  const columns = useListColumns('processes', fields, list.state.size);

  const filterCount = (scope === 'all' ? 1 : 0) + (status === 'all' ? 0 : 1);
  const activeFilters = filterCount + (search.trim() === '' ? 0 : 1);
  const clearFilters = () => {
    list.setSearch('');
    list.setFilters({ status: null, scope: null });
  };
  const refresh = () => void queryClient.invalidateQueries({ queryKey: processKeys.all });
  const updatedAt = data.dataUpdatedAt ? formatTime(data.dataUpdatedAt, { hour12: false }) : null;

  const chips: FilterChip[] = [];
  if (scope === 'all') {
    chips.push({
      id: 'scope',
      label: t('processes.chip.scope', { value: t('processes.scope.all') }),
      onRemove: () => list.setFilter('scope', null),
    });
  }
  if (status !== 'all') {
    chips.push({
      id: 'status',
      label: t('processes.chip.status', { value: processStatusLabel(status) }),
      onRemove: () => list.setFilter('status', null),
    });
  }
  const field = (label: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{label}</span>
      {control}
    </div>
  );

  let body: ReactNode;
  if (data.isPending) {
    body = <LoadingState label={t('processes.loading')} />;
  } else if (data.isError && !data.data) {
    body = (
      <ErrorState
        title={t('processes.error')}
        description={describeError(data.error).description}
        onRetry={() => void data.refetch()}
      />
    );
  } else if (rows.length === 0) {
    body =
      activeFilters > 0 && (search.trim() !== '' || status !== 'all') ? (
        <EmptyState
          compact
          title={t('processes.filtered')}
          description={t('processes.filteredHint')}
          action={
            <Button
              onClick={() => {
                list.setSearch('');
                list.setFilter('status', null);
              }}
            >
              {t('processes.clear')}
            </Button>
          }
        />
      ) : scope === 'portal' ? (
        <EmptyState
          compact
          title={t('processes.emptyPortal')}
          description={t('processes.emptyPortalHint')}
          action={
            <Button onClick={() => list.setFilter('scope', 'all')}>{t('processes.showAll')}</Button>
          }
        />
      ) : (
        <EmptyState compact title={t('processes.emptyAll')} />
      );
  } else {
    body = (
      <ListView
        items={paged.items}
        getKey={(process) => process.pid}
        mode={list.mode}
        size={list.state.size}
        label={t('processes.list')}
        fields={columns}
      />
    );
  }

  const showTools = !data.isPending && !(data.isError && !data.data);
  const hasNotes = Boolean(data.data?.truncated) || (data.isError && Boolean(data.data));
  const notes = hasNotes ? (
    <>
      {data.data?.truncated ? (
        <Alert
          type="warning"
          showIcon
          title={t('processes.truncated.title')}
          description={t('processes.truncated.hint', { n: PROCESS_LIST_LIMIT })}
        />
      ) : null}
      {data.isError && data.data ? (
        <Typography.Text type="danger" role="alert">
          {t('processes.refreshFailed', { message: describeError(data.error).description })}
        </Typography.Text>
      ) : null}
    </>
  ) : null;

  return (
    <>
      <PageActions>
        <label className="dwp-pp-switch">
          <Switch size="small" checked={auto} onChange={setAuto} />
          <span>{t('processes.auto')}</span>
        </label>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={data.isFetching && !data.isPending}
          onClick={refresh}
        >
          {t('processes.refresh')}
        </Button>
      </PageActions>
      {showTools ? (
        <PageSummary>
          <span role="status">
            {activeFilters > 0
              ? t('processes.summary.filtered', {
                  shown: rows.length,
                  total: data.data?.processes.length ?? 0,
                })
              : t('processes.summary.count', { n: rows.length })}
            {updatedAt ? ` · ${t('processes.summary.updated', { time: updatedAt })}` : ''}
          </span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('processes.tray.label')} count={activeFilters} stateKey="processes">
          <ListTools
            label={t('processes.toolsLabel')}
            search={{
              value: search,
              onChange: list.setSearch,
              label: t('processes.search.label'),
              placeholder: t('processes.search.placeholder'),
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
                  t('processes.filter.scope'),
                  <>
                    <div role="group" aria-label={t('processes.filter.scopeAria')}>
                      <Radio.Group
                        optionType="button"
                        value={scope}
                        onChange={(event) =>
                          list.setFilters({
                            scope: event.target.value as ProcessScope,
                            status: null,
                          })
                        }
                        options={[
                          { value: 'portal', label: t('processes.scope.portal') },
                          { value: 'all', label: t('processes.scope.all') },
                        ]}
                      />
                    </div>
                    <Typography.Text type="secondary" className="dwp-pp-status">
                      {t(
                        scope === 'all' ? 'processes.scope.allNote' : 'processes.scope.portalNote',
                      )}
                    </Typography.Text>
                  </>,
                )}
                {field(
                  t('processes.filter.status'),
                  <div role="group" aria-label={t('processes.filter.statusAria')}>
                    <Radio.Group
                      optionType="button"
                      value={status}
                      onChange={(event) =>
                        list.setFilter('status', event.target.value as StatusFilter)
                      }
                      options={[
                        { value: 'all', label: t('processes.filter.all', { n: counts.all }) },
                        ...PROCESS_STATUSES.map((value) => ({
                          value,
                          label: `${processStatusLabel(value)} (${counts[value]})`,
                        })),
                      ]}
                    />
                  </div>,
                )}
              </>
            }
          />
        </PageTray>
      ) : null}
      <ListRegion
        top={notes}
        footer={
          showTools && rows.length > 0 ? (
            <ListPagination
              label={t('processes.pager')}
              total={rows.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null
        }
      >
        <div className="dwp-region-pad">{body}</div>
      </ListRegion>

      {selectedPid !== null ? (
        <ProcessDetailDrawer
          pid={selectedPid}
          narrow={narrow}
          pollMs={pollMs}
          projectName={projectName}
          onClose={() => setSelectedPid(null)}
          onSelectPid={setSelectedPid}
          onStop={setStopTarget}
        />
      ) : null}
      {stopTarget ? (
        <StopProcessDialog
          key={stopTarget.pid}
          process={stopTarget}
          onClose={() => setStopTarget(null)}
          onStopped={() => setSelectedPid(null)}
        />
      ) : null}
    </>
  );
}
