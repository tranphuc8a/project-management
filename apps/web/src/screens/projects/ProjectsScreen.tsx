import { useMemo, useState } from 'react';
import {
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
  Input,
  Select,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectListItemDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { listProjects, projectKeys, setProjectFlag, type ProjectFlag } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { navigateTo } from '../../shell/navigation';
import { ProjectQuickActions } from './ProjectQuickActions';
import {
  defaultView,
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

function ProjectIdentity({
  project,
  onFlag,
}: {
  project: ProjectListItemDto;
  onFlag: (flag: ProjectFlag, value: boolean) => void;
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
      <Typography.Text type="secondary" className="dwp-project-path" title={project.path}>
        {project.path}
      </Typography.Text>
    </div>
  );
}

function ProjectMenu({
  project,
  onFlag,
}: {
  project: ProjectListItemDto;
  onFlag: (flag: ProjectFlag, value: boolean) => void;
}) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'open', label: 'Mở chi tiết' },
          {
            key: 'archive',
            icon: <InboxOutlined />,
            label: project.archived ? 'Bỏ lưu trữ' : 'Lưu trữ',
          },
        ],
        onClick: ({ key }) => {
          if (key === 'open') navigateTo(detailPath(project));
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

function ProjectTable({
  projects,
  onFlag,
  label,
}: {
  projects: ProjectListItemDto[];
  onFlag: (project: ProjectListItemDto, flag: ProjectFlag, value: boolean) => void;
  label: string;
}) {
  const columns: TableColumnsType<ProjectListItemDto> = [
    {
      title: 'Project',
      key: 'name',
      render: (_value, project) => (
        <ProjectIdentity project={project} onFlag={(flag, value) => onFlag(project, flag, value)} />
      ),
    },
    {
      title: 'Stack',
      key: 'stack',
      width: 180,
      render: (_value, project) => <StackCell project={project} />,
    },
    {
      title: 'Tags',
      key: 'tags',
      width: 160,
      render: (_value, project) => <TagList tags={project.tags} />,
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
          <ProjectMenu project={project} onFlag={(flag, value) => onFlag(project, flag, value)} />
        </div>
      ),
    },
  ];
  return (
    <Table
      size="small"
      rowKey="id"
      pagination={false}
      columns={columns}
      dataSource={projects}
      aria-label={label}
    />
  );
}

function ProjectCardList({
  projects,
  onFlag,
  label,
}: {
  projects: ProjectListItemDto[];
  onFlag: (project: ProjectListItemDto, flag: ProjectFlag, value: boolean) => void;
  label: string;
}) {
  return (
    <ul className="dwp-project-cards" aria-label={label}>
      {projects.map((project) => (
        <li key={project.id} className="dwp-project-card">
          <div className="dwp-project-card-head">
            <ProjectIdentity
              project={project}
              onFlag={(flag, value) => onFlag(project, flag, value)}
            />
            <ProjectMenu project={project} onFlag={(flag, value) => onFlag(project, flag, value)} />
          </div>
          <div className="dwp-project-card-meta">
            <StackCell project={project} />
            <TagList tags={project.tags} />
          </div>
          <ProjectQuickActions
            projectId={project.id}
            projectName={project.name}
            actions={project.actions}
          />
        </li>
      ))}
    </ul>
  );
}

const sortOptions: { value: SortKey; label: string }[] = [
  { value: 'name', label: 'Tên' },
  { value: 'updatedAt', label: 'Cập nhật gần đây' },
  { value: 'createdAt', label: 'Ngày tạo' },
];

export function ProjectsScreen({ initialSearch = '' }: { initialSearch?: string }) {
  const [view, setView] = useState<ProjectView>({ ...defaultView, search: initialSearch });
  const [includeArchived, setIncludeArchived] = useState(false);
  const narrow = useNarrowViewport();
  const flag = useProjectFlagMutation();

  const query = useQuery({
    queryKey: projectKeys.list({ includeArchived, limit: LIST_LIMIT }),
    queryFn: () => listProjects({ includeArchived, limit: LIST_LIMIT }),
  });

  const projects = useMemo(() => query.data?.data ?? [], [query.data]);
  const languages = useMemo(() => facetValues(projects, (item) => [item.language]), [projects]);
  const tags = useMemo(() => facetValues(projects, (item) => item.tags), [projects]);
  const filtered = useMemo(() => filterProjects(projects, view), [projects, view]);
  const groups = useMemo(() => groupProjects(filtered, view.groupBy), [filtered, view.groupBy]);

  const update = (patch: Partial<ProjectView>) => setView((current) => ({ ...current, ...patch }));
  const onFlag = (project: ProjectListItemDto, name: ProjectFlag, value: boolean) =>
    flag.mutate({ project, flag: name, value });
  const importButton = (
    <Button
      type="primary"
      icon={<PlusOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/projects/import')}
    >
      Import Project
    </Button>
  );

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
        action={importButton}
      />
    );
  } else if (filtered.length === 0) {
    body = (
      <EmptyState
        title="Không có project khớp bộ lọc"
        description="Thử đổi từ khóa hoặc bỏ bớt bộ lọc."
        action={
          <Button onClick={() => setView({ ...defaultView, groupBy: view.groupBy })}>
            Xóa bộ lọc
          </Button>
        }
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
              {narrow ? (
                <ProjectCardList projects={group.projects} onFlag={onFlag} label={label} />
              ) : (
                <ProjectTable projects={group.projects} onFlag={onFlag} label={label} />
              )}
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

  const showToolbar = !query.isPending && !query.isError && projects.length > 0;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar" role="search" aria-label="Tìm và lọc project">
        {showToolbar ? (
          <>
            <Input.Search
              allowClear
              className="dwp-projects-search"
              placeholder="Tìm theo tên, đường dẫn, tag…"
              aria-label="Tìm project"
              value={view.search}
              onChange={(event) => update({ search: event.target.value })}
            />
            <Select
              allowClear
              placeholder="Ngôn ngữ"
              aria-label="Lọc theo ngôn ngữ"
              className="dwp-projects-select"
              value={view.language}
              options={languages.map((value) => ({ value, label: value }))}
              onChange={(value: string | undefined) => update({ language: value ?? null })}
            />
            <Select
              allowClear
              placeholder="Tag"
              aria-label="Lọc theo tag"
              className="dwp-projects-select"
              value={view.tag}
              options={tags.map((value) => ({ value, label: value }))}
              onChange={(value: string | undefined) => update({ tag: value ?? null })}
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
              onChange={(value) => update({ status: value })}
            />
            <Select<SortKey>
              aria-label="Sắp xếp theo"
              className="dwp-projects-select"
              value={view.sortKey}
              options={sortOptions}
              onChange={(value) =>
                update({ sortKey: value, sortDirection: value === 'name' ? 'asc' : 'desc' })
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
              onChange={(value) => update({ sortDirection: value })}
            />
            <Select<GroupBy>
              aria-label="Nhóm theo"
              className="dwp-projects-select"
              value={view.groupBy}
              options={[
                { value: 'none', label: 'Không nhóm' },
                { value: 'language', label: 'Nhóm theo ngôn ngữ' },
              ]}
              onChange={(value) => update({ groupBy: value })}
            />
            <Checkbox
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            >
              Hiện đã lưu trữ
            </Checkbox>
          </>
        ) : null}
        <span className="dwp-projects-toolbar-spacer" />
        {projects.length > 0 || query.isPending || query.isError ? importButton : null}
      </div>
      {showToolbar ? (
        <Typography.Text type="secondary" role="status" className="dwp-projects-count">
          {hasActiveFilters(view)
            ? `${filtered.length}/${projects.length} project`
            : `${projects.length} project`}
        </Typography.Text>
      ) : null}
      {body}
    </div>
  );
}
