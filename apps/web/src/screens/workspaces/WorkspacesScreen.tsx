import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Select } from 'antd';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKSPACES_TOPIC } from '@dwp/contracts';
import type { WorkspaceDto, WorkspaceStatusDto } from '@dwp/contracts';
import { getWorkspaceStatus, listWorkspaces, workspaceKeys } from '../../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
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
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { DeleteWorkspaceModal } from './DeleteWorkspaceModal';
import { WorkspaceFormModal } from './WorkspaceFormModal';
import { isWorkspaceSortKey, matchesWorkspaceQuery, sortWorkspaces } from './workspace-list-model';
import { useWorkspaceFields, type WorkspaceStatusView } from './workspace-fields';
import { summarizeWorkspace, workspacePath } from './workspace-model';
import { pollInterval } from './useWorkspaceLive';
import '../executions/executions.css';
import './workspaces.css';

type StatusRow = { id: string; data: WorkspaceStatusDto | undefined; failed: boolean };

/** `/workspaces`: every workspace with its member count and overall state (from /status). */
export function WorkspacesScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const pollMs = pollInterval(connected, false);
  const list = useListView('workspaces', {
    mode: 'detail',
    filters: { sortKey: '', sortDirection: 'asc' },
  });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<WorkspaceDto | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
  useRealtimeTopic(WORKSPACES_TOPIC, { onEvent: refresh, onResync: refresh });

  const query = useQuery({
    queryKey: workspaceKeys.list,
    queryFn: listWorkspaces,
    refetchInterval: pollMs,
  });
  const all = useMemo(() => query.data ?? [], [query.data]);
  const search = list.state.search;
  const sortValue = list.filter('sortKey');
  const sortKey = isWorkspaceSortKey(sortValue) ? sortValue : null;
  const sortDirection = list.filter('sortDirection') === 'desc' ? 'desc' : 'asc';
  const workspaces = useMemo(
    () =>
      sortWorkspaces(
        all.filter((item) => matchesWorkspaceQuery(item, search)),
        sortKey,
        sortDirection,
      ),
    [all, search, sortKey, sortDirection],
  );
  const paged = usePagedItems(workspaces, list, query.isSuccess);
  // Status (member count, overall state) is read only for the workspaces on screen.
  const statuses = useQueries({
    queries: paged.items.map((workspace) => ({
      queryKey: workspaceKeys.status(workspace.id),
      queryFn: () => getWorkspaceStatus(workspace.id),
      refetchInterval: pollMs,
    })),
    combine: (results) =>
      results.map((result): Omit<StatusRow, 'id'> => ({
        data: result.data,
        failed: result.isError,
      })),
  });
  const statusById = useMemo(() => {
    const map = new Map<string, WorkspaceStatusView>();
    paged.items.forEach((item, index) => {
      map.set(item.id, statuses[index] ?? { data: undefined, failed: false });
    });
    return map;
  }, [paged.items, statuses]);
  const statusOf = useCallback(
    (id: string): WorkspaceStatusView => statusById.get(id) ?? { data: undefined, failed: false },
    [statusById],
  );

  const fields = useWorkspaceFields({ statusOf, onEdit: setEditing, onDelete: setDeleting });
  const columns = useListColumns('workspaces', fields, list.state.size);

  const sortLabels = {
    name: t('workspaces.sort.name'),
    updatedAt: t('workspaces.sort.updatedAt'),
  };
  const filterCount = sortKey === null ? 0 : 1;
  const activeFilters = filterCount + (search.trim() === '' ? 0 : 1);
  const chips: FilterChip[] =
    sortKey === null
      ? []
      : [
          {
            id: 'sort',
            label: t('workspaces.chip.sort', { value: sortLabels[sortKey] }),
            onRemove: () => list.setFilters({ sortKey: null, sortDirection: null }),
          },
        ];
  const clearFilters = () => {
    list.setSearch('');
    list.setFilters({ sortKey: null, sortDirection: null });
  };
  const field = (label: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{label}</span>
      {control}
    </div>
  );

  let body: ReactNode;
  if (query.isPending) {
    body = <LoadingState label={t('workspaces.loading')} />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title={t('workspaces.error')}
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (all.length === 0) {
    body = (
      <EmptyState
        compact
        title={t('workspaces.none')}
        description={t('workspaces.noneHint')}
        action={
          <Button type="primary" onClick={() => setCreating(true)}>
            {t('workspaces.createFirst')}
          </Button>
        }
      />
    );
  } else if (workspaces.length === 0) {
    body = (
      <EmptyState
        compact
        title={t('workspaces.noMatch')}
        action={<Button onClick={() => list.setSearch('')}>{t('workspaces.clearSearch')}</Button>}
      />
    );
  } else {
    body = (
      <ListView
        items={paged.items}
        getKey={(workspace) => workspace.id}
        mode={list.mode}
        size={list.state.size}
        label={t('workspaces.title')}
        fields={columns}
        virtualize={false}
        sort={{
          key: sortKey,
          direction: sortDirection,
          onChange: (key, direction) => list.setFilters({ sortKey: key, sortDirection: direction }),
        }}
      />
    );
  }

  const showTools = query.isSuccess && all.length > 0;
  return (
    <>
      <PageActions>
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setCreating(true)}
        >
          {t('workspaces.create')}
        </Button>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={query.isFetching && !query.isPending}
          onClick={refresh}
        >
          {t('workspaces.refresh')}
        </Button>
      </PageActions>
      {showTools ? (
        <PageSummary>
          <span role="status">
            {search.trim() !== ''
              ? t('workspaces.summary.filtered', { shown: workspaces.length, total: all.length })
              : t('workspaces.summary.count', { n: all.length })}
          </span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('workspaces.tray.label')} count={activeFilters} stateKey="workspaces">
          <ListTools
            label={t('workspaces.toolsLabel')}
            search={{
              value: search,
              onChange: list.setSearch,
              label: t('workspaces.search.label'),
              placeholder: t('workspaces.search.placeholder'),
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
            filters={field(
              t('workspaces.filter.sort'),
              <div className="dwp-lv-filter-row">
                <Select<string>
                  aria-label={t('workspaces.filter.sortAria')}
                  value={sortKey ?? ''}
                  options={[
                    { value: '', label: t('workspaces.sort.default') },
                    { value: 'name', label: sortLabels.name },
                    { value: 'updatedAt', label: sortLabels.updatedAt },
                  ]}
                  onChange={(value) =>
                    list.setFilters({
                      sortKey: value === '' ? null : value,
                      sortDirection: value === 'updatedAt' ? 'desc' : null,
                    })
                  }
                />
                <Select<'asc' | 'desc'>
                  aria-label={t('workspaces.filter.directionAria')}
                  value={sortDirection}
                  disabled={sortKey === null}
                  options={[
                    { value: 'asc', label: t('workspaces.sort.asc') },
                    { value: 'desc', label: t('workspaces.sort.desc') },
                  ]}
                  onChange={(value) => list.setFilter('sortDirection', value)}
                />
              </div>,
            )}
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools && workspaces.length > 0 ? (
            <ListPagination
              label={t('workspaces.pager')}
              total={workspaces.length}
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

      {creating ? (
        <WorkspaceFormModal
          onClose={() => setCreating(false)}
          onSaved={(saved) => navigateTo(workspacePath(saved.id))}
        />
      ) : null}
      {editing ? <WorkspaceFormModal workspace={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <DeleteWorkspaceModal
          workspace={deleting}
          memberCount={summarizeWorkspace(statusOf(deleting.id).data)?.total ?? null}
          onClose={() => setDeleting(null)}
          onDeleted={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}
