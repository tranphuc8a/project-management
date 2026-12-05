import { useMemo, useState, type ReactNode } from 'react';
import { BranchesOutlined, InfoCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Checkbox, Select, Tooltip, Typography } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectListItemDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { listProjects, projectKeys, setProjectFlag, type ProjectFlag } from '../../api/projects';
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
import { describeError, useT, type TFunction } from '../../i18n';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { navigateTo } from '../../shell/navigation';
import { CloneRepositoryModal } from './CloneRepositoryModal';
import { DuplicateProjectModal } from './DuplicateProjectModal';
import { useProjectFields, type ItemHandlers } from './project-fields';
import {
  facetValues,
  filterProjects,
  groupProjects,
  hasActiveFilters,
  type GroupBy,
  type ProjectView,
  type SortKey,
  type StatusFilter,
} from './project-view';
import './projects.css';

const LIST_LIMIT = 200;

export { useNarrowViewport };

function useProjectFlagMutation() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  return useMutation({
    mutationFn: (input: { project: ProjectListItemDto; flag: ProjectFlag; value: boolean }) =>
      setProjectFlag(input.project.id, input.flag, input.value),
    onSuccess: async (_data, { project, flag, value }) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      const verb = {
        favorite: t(value ? 'projects.screen.flag.favoriteOn' : 'projects.screen.flag.favoriteOff'),
        pin: t(value ? 'projects.screen.flag.pinOn' : 'projects.screen.flag.pinOff'),
        archive: t(value ? 'projects.screen.flag.archiveOn' : 'projects.screen.flag.archiveOff'),
      }[flag];
      void message.success(t('projects.screen.flag.done', { verb, name: project.name }));
    },
    onError: (error: Error) => void message.error(describeError(error).description),
  });
}

const sortOptions = (t: TFunction): { value: SortKey; label: string }[] => [
  { value: 'name', label: t('projects.screen.sortName') },
  { value: 'updatedAt', label: t('projects.screen.sortUpdated') },
  { value: 'createdAt', label: t('projects.screen.sortCreated') },
];

const listDefaults = {
  mode: 'detail',
  pageSize: 25,
  filters: { sortKey: 'name', sortDirection: 'asc', status: 'all', groupBy: 'none' },
} as const;

export function ProjectsScreen() {
  usePageKind('workbench');
  const { t } = useT();
  const list = useListView('projects', listDefaults);
  const includeArchived = list.filter('archived') === '1';
  const flag = useProjectFlagMutation();
  const [duplicating, setDuplicating] = useState<ProjectListItemDto | null>(null);
  const [cloning, setCloning] = useState(false);

  const { filter, state } = list;
  const view = useMemo<ProjectView>(
    () => ({
      search: state.search,
      language: filter('language') || null,
      tag: filter('tag') || null,
      status: (filter('status') || 'all') as StatusFilter,
      sortKey: (filter('sortKey') || 'name') as SortKey,
      sortDirection: filter('sortDirection') === 'desc' ? 'desc' : 'asc',
      groupBy: (filter('groupBy') || 'none') as GroupBy,
    }),
    [filter, state.search],
  );

  const query = useQuery({
    queryKey: projectKeys.list({ includeArchived, limit: LIST_LIMIT }),
    queryFn: () => listProjects({ includeArchived, limit: LIST_LIMIT }),
    // Toggling "show archived" changes the query key: keep the list (and the tools row with its
    // open dialog) on screen while the new one loads instead of flashing the loading state.
    placeholderData: keepPreviousData,
  });

  const projects = useMemo(() => query.data?.data ?? [], [query.data]);
  const languages = useMemo(() => facetValues(projects, (item) => [item.language]), [projects]);
  const tags = useMemo(() => facetValues(projects, (item) => item.tags), [projects]);
  const filtered = useMemo(() => filterProjects(projects, view), [projects, view]);
  const paged = usePagedItems(filtered, list, query.isSuccess);
  const groups = useMemo(
    () => groupProjects(paged.items, view.groupBy),
    [paged.items, view.groupBy],
  );

  const { mutate: mutateFlag } = flag;
  const handlers = useMemo<ItemHandlers>(
    () => ({
      onFlag: (project, name, value) => mutateFlag({ project, flag: name, value }),
      onDuplicate: setDuplicating,
    }),
    [mutateFlag],
  );
  const fields = useProjectFields(handlers);
  const columns = useListColumns('projects', fields, list.state.size);

  const importButton = (
    <Button
      type="primary"
      icon={<PlusOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/projects/import')}
    >
      {t('projects.screen.import')}
    </Button>
  );
  const cloneButton = (
    <Button icon={<BranchesOutlined aria-hidden="true" />} onClick={() => setCloning(true)}>
      {t('projects.screen.clone')}
    </Button>
  );
  const clearFilters = () => {
    list.setSearch('');
    list.setFilters({ language: null, tag: null, status: null, archived: null });
  };
  const filterCount =
    (view.language === null ? 0 : 1) +
    (view.tag === null ? 0 : 1) +
    (view.status === 'all' ? 0 : 1) +
    (includeArchived ? 1 : 0);
  const activeFilters = filterCount + (view.search.trim() === '' ? 0 : 1);

  const chips: FilterChip[] = [];
  if (view.language !== null) {
    chips.push({
      id: 'language',
      label: t('projects.chip.language', { value: view.language }),
      onRemove: () => list.setFilter('language', null),
    });
  }
  if (view.tag !== null) {
    chips.push({
      id: 'tag',
      label: t('projects.chip.tag', { value: view.tag }),
      onRemove: () => list.setFilter('tag', null),
    });
  }
  if (view.status !== 'all') {
    chips.push({
      id: 'status',
      label: t(view.status === 'favorite' ? 'projects.chip.favorite' : 'projects.chip.pinned'),
      onRemove: () => list.setFilter('status', null),
    });
  }
  if (includeArchived) {
    chips.push({
      id: 'archived',
      label: t('projects.chip.archived'),
      onRemove: () => list.setFilter('archived', null),
    });
  }

  let body;
  if (query.isPending) {
    body = <LoadingState label={t('projects.screen.loading')} />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title={t('projects.screen.loadError')}
        description={describeError(query.error).description}
        {...(query.error instanceof ApiClientError ? { code: query.error.code } : {})}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (projects.length === 0) {
    body = (
      <EmptyState
        title={t('projects.screen.empty')}
        description={t('projects.screen.emptyHint')}
        action={
          <>
            {importButton} {cloneButton}
          </>
        }
      />
    );
  } else if (filtered.length === 0) {
    body = (
      <EmptyState
        title={t('projects.screen.noMatch')}
        description={t('projects.screen.noMatchHint')}
        action={<Button onClick={clearFilters}>{t('projects.screen.clearFilters')}</Button>}
      />
    );
  } else {
    const grouped = view.groupBy !== 'none';
    body = (
      <div className="dwp-project-groups">
        {groups.map((group) => {
          const headingId = `project-group-${group.key}`;
          const label = group.label || t('projects.screen.groupFallback');
          return (
            <section key={group.key} aria-labelledby={group.label ? headingId : undefined}>
              {group.label ? (
                <Typography.Title level={3} id={headingId} className="dwp-project-group-title">
                  {group.label}{' '}
                  <Typography.Text type="secondary">({group.projects.length})</Typography.Text>
                </Typography.Title>
              ) : null}
              <ListView
                items={group.projects}
                getKey={(project) => project.id}
                mode={list.mode}
                size={list.state.size}
                label={label}
                fields={columns}
                virtualize={!grouped}
                sort={{
                  key: view.sortKey,
                  direction: view.sortDirection,
                  onChange: (key, direction) =>
                    list.setFilters({ sortKey: key, sortDirection: direction }),
                }}
              />
            </section>
          );
        })}
        {query.data?.nextCursor ? (
          <Typography.Text type="secondary" role="status">
            {t('projects.screen.limit', { n: LIST_LIMIT })}
          </Typography.Text>
        ) : null}
      </div>
    );
  }

  const showTools = !query.isPending && !query.isError && projects.length > 0;
  const field = (labelText: string, control: ReactNode) => (
    <div className="dwp-lv-filter-field">
      <span className="dwp-lv-filter-label">{labelText}</span>
      {control}
    </div>
  );

  return (
    <>
      {/* The empty state offers the same two buttons itself. */}
      {projects.length > 0 || query.isPending || query.isError ? (
        <PageActions>
          {cloneButton}
          {importButton}
        </PageActions>
      ) : null}
      {showTools ? (
        <PageSummary>
          <span role="status">
            {hasActiveFilters(view)
              ? t('projects.summary.filtered', { shown: filtered.length, total: projects.length })
              : t('projects.summary.count', { n: projects.length })}
          </span>
        </PageSummary>
      ) : null}
      {showTools ? (
        <PageTray label={t('projects.tray.label')} count={activeFilters} stateKey="projects">
          <ListTools
            label={t('projects.screen.noun')}
            search={{
              value: list.state.search,
              onChange: list.setSearch,
              label: t('projects.screen.searchLabel'),
              placeholder: t('projects.screen.searchPlaceholder'),
            }}
            onReset={clearFilters}
            activeFilters={activeFilters}
            filterCount={filterCount + (view.sortKey !== 'name' || view.groupBy !== 'none' ? 1 : 0)}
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
                  t('projects.filter.language'),
                  <Select
                    allowClear
                    placeholder={t('projects.screen.all')}
                    aria-label={t('projects.screen.filterLanguage')}
                    value={view.language}
                    options={languages.map((value) => ({ value, label: value }))}
                    onChange={(value: string | undefined) =>
                      list.setFilter('language', value ?? null)
                    }
                  />,
                )}
                {field(
                  t('projects.filter.tag'),
                  <Select
                    allowClear
                    placeholder={t('projects.screen.all')}
                    aria-label={t('projects.screen.filterTag')}
                    value={view.tag}
                    options={tags.map((value) => ({ value, label: value }))}
                    onChange={(value: string | undefined) => list.setFilter('tag', value ?? null)}
                  />,
                )}
                {field(
                  t('projects.filter.status'),
                  <Select<StatusFilter>
                    aria-label={t('projects.screen.filterStatus')}
                    value={view.status}
                    options={[
                      { value: 'all', label: t('projects.screen.all') },
                      { value: 'favorite', label: t('projects.screen.statusFavorite') },
                      { value: 'pinned', label: t('projects.screen.statusPinned') },
                    ]}
                    onChange={(value) => list.setFilter('status', value)}
                  />,
                )}
                {field(
                  t('projects.filter.sort'),
                  <div className="dwp-lv-filter-row">
                    <Select<SortKey>
                      aria-label={t('projects.screen.sortBy')}
                      value={view.sortKey}
                      options={sortOptions(t)}
                      onChange={(value) =>
                        list.setFilters({
                          sortKey: value,
                          sortDirection: value === 'name' ? 'asc' : 'desc',
                        })
                      }
                    />
                    <Select<'asc' | 'desc'>
                      aria-label={t('projects.screen.sortOrder')}
                      value={view.sortDirection}
                      options={[
                        { value: 'asc', label: t('projects.screen.asc') },
                        { value: 'desc', label: t('projects.screen.desc') },
                      ]}
                      onChange={(value) => list.setFilter('sortDirection', value)}
                    />
                  </div>,
                )}
                {field(
                  t('projects.filter.group'),
                  <div className="dwp-lv-filter-row">
                    <Select<GroupBy>
                      aria-label={t('projects.screen.groupBy')}
                      value={view.groupBy}
                      options={[
                        { value: 'none', label: t('projects.screen.groupNone') },
                        { value: 'language', label: t('projects.screen.groupLanguage') },
                      ]}
                      onChange={(value) => list.setFilter('groupBy', value)}
                    />
                    <Tooltip title={t('projects.filter.groupNote')}>
                      <Button
                        type="text"
                        className="dwp-lv-filter-info"
                        icon={<InfoCircleOutlined aria-hidden="true" />}
                        aria-label={t('projects.filter.groupNoteButton')}
                      />
                    </Tooltip>
                  </div>,
                )}
                <Checkbox
                  checked={includeArchived}
                  onChange={(event) =>
                    list.setFilter('archived', event.target.checked ? '1' : null)
                  }
                >
                  {t('projects.screen.showArchived')}
                </Checkbox>
              </>
            }
          />
        </PageTray>
      ) : null}
      <ListRegion
        footer={
          showTools && filtered.length > 0 ? (
            <ListPagination
              label={t('projects.screen.noun')}
              total={filtered.length}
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
      {duplicating ? (
        <DuplicateProjectModal
          key={duplicating.id}
          project={duplicating}
          onClose={() => setDuplicating(null)}
        />
      ) : null}
      {cloning ? <CloneRepositoryModal onClose={() => setCloning(false)} /> : null}
    </>
  );
}
