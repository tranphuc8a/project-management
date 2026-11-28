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
import { useT } from '../../i18n';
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
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  return useMutation({
    mutationFn: (input: { project: ProjectListItemDto; flag: ProjectFlag; value: boolean }) =>
      setProjectFlag(input.project.id, input.flag, input.value),
    onSuccess: async (_data, { project, flag, value }) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      const verb = {
        favorite: value ? 'Đã đánh dấu yêu thích' : 'Đã bỏ yêu thích',
        pin: value ? 'Đã ghim' : 'Đã bỏ ghim',
        archive: value ? 'Đã lưu trữ' : 'Đã bỏ lưu trữ',
      }[flag];
      void message.success(`${verb}: ${project.name}`);
    },
    onError: (error: Error) => void message.error(error.message),
  });
}

const sortOptions: { value: SortKey; label: string }[] = [
  { value: 'name', label: 'Tên' },
  { value: 'updatedAt', label: 'Cập nhật gần đây' },
  { value: 'createdAt', label: 'Ngày tạo' },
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
      Import Project
    </Button>
  );
  const cloneButton = (
    <Button icon={<BranchesOutlined aria-hidden="true" />} onClick={() => setCloning(true)}>
      Clone từ remote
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
    body = <LoadingState label="Đang tải danh sách project" />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title="Không tải được danh sách project"
        description={query.error.message}
        {...(query.error instanceof ApiClientError ? { code: query.error.code } : {})}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (projects.length === 0) {
    body = (
      <EmptyState
        title="Chưa có project nào"
        description="Nhập một thư mục project cục bộ để portal gợi ý action Build/Run. Việc phát hiện không thay đổi file của project."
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
        title="Không có project khớp bộ lọc"
        description="Thử đổi từ khóa hoặc bỏ bớt bộ lọc."
        action={<Button onClick={clearFilters}>Xóa bộ lọc</Button>}
      />
    );
  } else {
    const grouped = view.groupBy !== 'none';
    body = (
      <div className="dwp-project-groups">
        {groups.map((group) => {
          const headingId = `project-group-${group.key}`;
          const label = group.label || 'Danh sách project';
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
            Chỉ hiển thị {LIST_LIMIT} project đầu tiên. Dùng ô tìm kiếm để thu hẹp danh sách.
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
            label="project"
            search={{
              value: list.state.search,
              onChange: list.setSearch,
              label: 'Tìm project',
              placeholder: 'Tìm theo tên, đường dẫn, tag…',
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
                    placeholder="Tất cả"
                    aria-label="Lọc theo ngôn ngữ"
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
                    placeholder="Tất cả"
                    aria-label="Lọc theo tag"
                    value={view.tag}
                    options={tags.map((value) => ({ value, label: value }))}
                    onChange={(value: string | undefined) => list.setFilter('tag', value ?? null)}
                  />,
                )}
                {field(
                  t('projects.filter.status'),
                  <Select<StatusFilter>
                    aria-label="Lọc theo trạng thái"
                    value={view.status}
                    options={[
                      { value: 'all', label: 'Tất cả' },
                      { value: 'favorite', label: 'Yêu thích' },
                      { value: 'pinned', label: 'Đã ghim' },
                    ]}
                    onChange={(value) => list.setFilter('status', value)}
                  />,
                )}
                {field(
                  t('projects.filter.sort'),
                  <div className="dwp-lv-filter-row">
                    <Select<SortKey>
                      aria-label="Sắp xếp theo"
                      value={view.sortKey}
                      options={sortOptions}
                      onChange={(value) =>
                        list.setFilters({
                          sortKey: value,
                          sortDirection: value === 'name' ? 'asc' : 'desc',
                        })
                      }
                    />
                    <Select<'asc' | 'desc'>
                      aria-label="Thứ tự sắp xếp"
                      value={view.sortDirection}
                      options={[
                        { value: 'asc', label: 'Tăng dần' },
                        { value: 'desc', label: 'Giảm dần' },
                      ]}
                      onChange={(value) => list.setFilter('sortDirection', value)}
                    />
                  </div>,
                )}
                {field(
                  t('projects.filter.group'),
                  <div className="dwp-lv-filter-row">
                    <Select<GroupBy>
                      aria-label="Nhóm theo"
                      value={view.groupBy}
                      options={[
                        { value: 'none', label: 'Không nhóm' },
                        { value: 'language', label: 'Nhóm theo ngôn ngữ' },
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
                  Hiện đã lưu trữ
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
              label="project"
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
