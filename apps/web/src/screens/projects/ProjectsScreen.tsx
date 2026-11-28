import { useMemo, useState } from 'react';
import {
  BranchesOutlined,
  CopyOutlined,
  EditOutlined,
  InboxOutlined,
  MoreOutlined,
  PlusOutlined,
  PushpinFilled,
  PushpinOutlined,
  StarFilled,
  StarOutlined,
} from '@ant-design/icons';
import {
  App as AntdApp,
  Button,
  Checkbox,
  Dropdown,
  Select,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectListItemDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { listProjects, projectKeys, setProjectFlag, type ProjectFlag } from '../../api/projects';
import {
  EmptyState,
  ErrorState,
  isCompactSize,
  ListPagination,
  ListToolbar,
  ListView,
  LoadingState,
  showsRichDetails,
  useListView,
  usePagedItems,
  type ListSize,
} from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { navigateTo } from '../../shell/navigation';
import { CloneRepositoryModal } from './CloneRepositoryModal';
import { DuplicateProjectModal } from './DuplicateProjectModal';
import { ProjectQuickActions } from './ProjectQuickActions';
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

function detailPath(project: ProjectListItemDto): string {
  return `/projects/${encodeURIComponent(project.id)}`;
}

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

type ItemHandlers = {
  onFlag: (project: ProjectListItemDto, flag: ProjectFlag, value: boolean) => void;
  onDuplicate: (project: ProjectListItemDto) => void;
};

function ProjectAvatar({ project }: { project: ProjectListItemDto }) {
  return (
    <span className="dwp-lv-avatar" aria-hidden="true">
      {project.name.trim().slice(0, 2) || '?'}
    </span>
  );
}

function ProjectIdentity({
  project,
  onFlag,
  showPath = true,
}: {
  project: ProjectListItemDto;
  onFlag: (flag: ProjectFlag, value: boolean) => void;
  showPath?: boolean;
}) {
  return (
    <div className="dwp-project-identity">
      <div className="dwp-project-title-row">
        <Button
          type="link"
          className="dwp-project-name"
          onClick={() => navigateTo(detailPath(project))}
        >
          {project.name}
        </Button>
        {project.archived ? <Tag>Đã lưu trữ</Tag> : null}
        <Tooltip title={project.favorite ? 'Bỏ yêu thích' : 'Yêu thích'}>
          <Button
            type="text"
            size="small"
            aria-pressed={project.favorite}
            aria-label={`Yêu thích ${project.name}`}
            icon={project.favorite ? <StarFilled /> : <StarOutlined />}
            onClick={() => onFlag('favorite', !project.favorite)}
          />
        </Tooltip>
        <Tooltip title={project.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}>
          <Button
            type="text"
            size="small"
            aria-pressed={project.pinned}
            aria-label={`Ghim ${project.name}`}
            icon={project.pinned ? <PushpinFilled /> : <PushpinOutlined />}
            onClick={() => onFlag('pin', !project.pinned)}
          />
        </Tooltip>
      </div>
      {showPath ? (
        <Typography.Text type="secondary" className="dwp-project-path" title={project.path}>
          {project.path}
        </Typography.Text>
      ) : null}
    </div>
  );
}

function ProjectMenu({
  project,
  onFlag,
  onDuplicate,
}: {
  project: ProjectListItemDto;
  onFlag: (flag: ProjectFlag, value: boolean) => void;
  onDuplicate: () => void;
}) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'open', label: 'Mở chi tiết' },
          { key: 'edit', icon: <EditOutlined />, label: 'Chỉnh sửa' },
          { key: 'duplicate', icon: <CopyOutlined />, label: 'Nhân bản record…' },
          {
            key: 'archive',
            icon: <InboxOutlined />,
            label: project.archived ? 'Bỏ lưu trữ' : 'Lưu trữ',
          },
        ],
        onClick: ({ key }) => {
          if (key === 'open') navigateTo(detailPath(project));
          if (key === 'edit') navigateTo(`${detailPath(project)}?edit=1`);
          if (key === 'duplicate') onDuplicate();
          if (key === 'archive') onFlag('archive', !project.archived);
        },
      }}
    >
      <Button
        type="text"
        size="small"
        icon={<MoreOutlined />}
        aria-label={`Thêm thao tác cho ${project.name}`}
      />
    </Dropdown>
  );
}

function StackCell({ project }: { project: ProjectListItemDto }) {
  const label = [project.language, project.framework].filter(Boolean).join(' · ');
  return label ? <span>{label}</span> : <Typography.Text type="secondary">—</Typography.Text>;
}

function TagList({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="dwp-project-tags">
      {tags.map((tag) => (
        <Tag key={tag}>{tag}</Tag>
      ))}
    </span>
  );
}

function formatUpdated(timestamp: number): string {
  return new Date(timestamp).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}

/** Grid card: richer with density (small: identity only; large and huge add description/meta). */
function ProjectCard({
  project,
  size,
  handlers,
}: {
  project: ProjectListItemDto;
  size: ListSize;
  handlers: ItemHandlers;
}) {
  const onFlag = (flag: ProjectFlag, value: boolean) => handlers.onFlag(project, flag, value);
  const compact = isCompactSize(size);
  const rich = showsRichDetails(size);
  return (
    <>
      <div className="dwp-project-card-head">
        <span className="dwp-project-card-title">
          <ProjectAvatar project={project} />
          <ProjectIdentity project={project} onFlag={onFlag} showPath={!compact} />
        </span>
        <ProjectMenu
          project={project}
          onFlag={onFlag}
          onDuplicate={() => handlers.onDuplicate(project)}
        />
      </div>
      <div className="dwp-project-card-meta">
        <StackCell project={project} />
        {compact ? null : <TagList tags={project.tags} />}
      </div>
      {rich && project.description ? (
        <Typography.Paragraph type="secondary" className="dwp-project-description">
          {project.description}
        </Typography.Paragraph>
      ) : null}
      {rich ? (
        <div className="dwp-project-card-meta dwp-project-facts">
          <span>Cổng mặc định: {project.defaultPort ?? '—'}</span>
          <span>{project.actions.length} action</span>
          <span>Cập nhật {formatUpdated(project.updatedAt)}</span>
        </div>
      ) : null}
      {compact ? null : (
        <ProjectQuickActions
          projectId={project.id}
          projectName={project.name}
          actions={project.actions}
        />
      )}
    </>
  );
}

/** Compact row: avatar, identity, stack, tags, quick actions. */
function ProjectRow({
  project,
  handlers,
}: {
  project: ProjectListItemDto;
  handlers: ItemHandlers;
}) {
  const onFlag = (flag: ProjectFlag, value: boolean) => handlers.onFlag(project, flag, value);
  return (
    <>
      <span className="dwp-project-card-title">
        <ProjectAvatar project={project} />
        <ProjectIdentity project={project} onFlag={onFlag} />
      </span>
      <div className="dwp-project-card-meta">
        <StackCell project={project} />
        <TagList tags={project.tags} />
      </div>
      <div className="dwp-project-actions">
        <ProjectQuickActions
          projectId={project.id}
          projectName={project.name}
          actions={project.actions}
        />
        <ProjectMenu
          project={project}
          onFlag={onFlag}
          onDuplicate={() => handlers.onDuplicate(project)}
        />
      </div>
    </>
  );
}

function projectColumns(handlers: ItemHandlers): TableColumnsType<ProjectListItemDto> {
  return [
    {
      title: 'Project',
      key: 'name',
      render: (_value, project) => (
        <ProjectIdentity
          project={project}
          onFlag={(flag, value) => handlers.onFlag(project, flag, value)}
        />
      ),
    },
    {
      title: 'Stack',
      key: 'stack',
      width: 160,
      render: (_value, project) => <StackCell project={project} />,
    },
    {
      title: 'Tags',
      key: 'tags',
      width: 160,
      render: (_value, project) => <TagList tags={project.tags} />,
    },
    {
      title: 'Cổng',
      key: 'port',
      width: 70,
      responsive: ['xl'],
      render: (_value, project) => project.defaultPort ?? '—',
    },
    {
      title: 'Cập nhật',
      key: 'updatedAt',
      width: 140,
      render: (_value, project) => formatUpdated(project.updatedAt),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 260,
      render: (_value, project) => (
        <div className="dwp-project-actions">
          <ProjectQuickActions
            projectId={project.id}
            projectName={project.name}
            actions={project.actions}
          />
          <ProjectMenu
            project={project}
            onFlag={(flag, value) => handlers.onFlag(project, flag, value)}
            onDuplicate={() => handlers.onDuplicate(project)}
          />
        </div>
      ),
    },
  ];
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

  const handlers: ItemHandlers = {
    onFlag: (project, name, value) => flag.mutate({ project, flag: name, value }),
    onDuplicate: setDuplicating,
  };
  const columns = projectColumns(handlers);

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
  const activeFilters =
    (view.search.trim() === '' ? 0 : 1) +
    (view.language === null ? 0 : 1) +
    (view.tag === null ? 0 : 1) +
    (view.status === 'all' ? 0 : 1) +
    (includeArchived ? 1 : 0);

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
                columns={columns}
                renderCard={(project, { size }) => (
                  <ProjectCard project={project} size={size} handlers={handlers} />
                )}
                renderRow={(project) => <ProjectRow project={project} handlers={handlers} />}
              />
            </section>
          );
        })}
        <ListPagination
          label="project"
          total={filtered.length}
          page={paged.page}
          pageSize={list.state.pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
        {query.data?.nextCursor ? (
          <Typography.Text type="secondary" role="status">
            Chỉ hiển thị {LIST_LIMIT} project đầu tiên. Dùng ô tìm kiếm để thu hẹp danh sách.
          </Typography.Text>
        ) : null}
      </div>
    );
  }

  const showToolbar = !query.isPending && !query.isError && projects.length > 0;
  const actions = (
    <>
      {cloneButton}
      {importButton}
    </>
  );

  return (
    <div className="dwp-projects-screen">
      {showToolbar ? (
        <ListToolbar
          label="project"
          search={{
            value: list.state.search,
            onChange: list.setSearch,
            label: 'Tìm project',
            placeholder: 'Tìm theo tên, đường dẫn, tag…',
          }}
          onReset={clearFilters}
          activeFilters={activeFilters}
          mode={list.state.mode}
          effectiveMode={list.mode}
          onModeChange={list.setMode}
          size={list.state.size}
          onSizeChange={list.setSize}
          actions={actions}
          filters={
            <>
              <Select
                allowClear
                placeholder="Ngôn ngữ"
                aria-label="Lọc theo ngôn ngữ"
                className="dwp-projects-select"
                value={view.language}
                options={languages.map((value) => ({ value, label: value }))}
                onChange={(value: string | undefined) => list.setFilter('language', value ?? null)}
              />
              <Select
                allowClear
                placeholder="Tag"
                aria-label="Lọc theo tag"
                className="dwp-projects-select"
                value={view.tag}
                options={tags.map((value) => ({ value, label: value }))}
                onChange={(value: string | undefined) => list.setFilter('tag', value ?? null)}
              />
              <Select<StatusFilter>
                aria-label="Lọc theo trạng thái"
                className="dwp-projects-select"
                value={view.status}
                options={[
                  { value: 'all', label: 'Tất cả' },
                  { value: 'favorite', label: 'Yêu thích' },
                  { value: 'pinned', label: 'Đã ghim' },
                ]}
                onChange={(value) => list.setFilter('status', value)}
              />
              <Select<SortKey>
                aria-label="Sắp xếp theo"
                className="dwp-projects-select"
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
                className="dwp-projects-select dwp-projects-select-narrow"
                value={view.sortDirection}
                options={[
                  { value: 'asc', label: 'Tăng dần' },
                  { value: 'desc', label: 'Giảm dần' },
                ]}
                onChange={(value) => list.setFilter('sortDirection', value)}
              />
              <Select<GroupBy>
                aria-label="Nhóm theo"
                className="dwp-projects-select"
                value={view.groupBy}
                options={[
                  { value: 'none', label: 'Không nhóm' },
                  { value: 'language', label: 'Nhóm theo ngôn ngữ' },
                ]}
                onChange={(value) => list.setFilter('groupBy', value)}
              />
              <Checkbox
                checked={includeArchived}
                onChange={(event) => list.setFilter('archived', event.target.checked ? '1' : null)}
              >
                Hiện đã lưu trữ
              </Checkbox>
            </>
          }
        />
      ) : (
        <div className="dwp-projects-toolbar">
          <span className="dwp-projects-toolbar-spacer" />
          {projects.length > 0 || query.isPending || query.isError ? actions : null}
        </div>
      )}
      {showToolbar ? (
        <Typography.Text type="secondary" role="status" className="dwp-projects-count">
          {hasActiveFilters(view)
            ? `${filtered.length}/${projects.length} project`
            : `${projects.length} project`}
        </Typography.Text>
      ) : null}
      {showToolbar && view.groupBy !== 'none' && paged.pageCount > 1 ? (
        <Typography.Text type="secondary" role="note" className="dwp-projects-count">
          Nhóm chỉ áp dụng trong trang này ({paged.pageCount} trang); số trong ngoặc là số project
          của nhóm trên trang hiện tại.
        </Typography.Text>
      ) : null}
      {body}
      {duplicating ? (
        <DuplicateProjectModal
          key={duplicating.id}
          project={duplicating}
          onClose={() => setDuplicating(null)}
        />
      ) : null}
      {cloning ? <CloneRepositoryModal onClose={() => setCloning(false)} /> : null}
    </div>
  );
}
