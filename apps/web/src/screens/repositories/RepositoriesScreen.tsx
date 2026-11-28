import { formatDateTime } from '../../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CloudDownloadOutlined,
  EditOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { Button, Dropdown, Input, Select, Tag, Typography, type TableColumnsType } from 'antd';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { RepoDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { getGitStatus, gitKeys } from '../../api/git';
import { listRepos, repoKeys } from '../../api/repos';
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
  type ListSize,
} from '../../design-system';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { navigateTo, noteLocationReplaced } from '../../shell/navigation';
import { AddRepositoryModal, InitRepositoryModal } from './AddRepositoryModal';
import { CloneJobsBanner, CloneRepoModal } from './CloneRepoModal';
import { EditRepositoryModal, UnregisterRepositoryModal } from './RepoManageModals';
import {
  lastPageOf,
  parseIsGitFilter,
  repoKind,
  repoKindLabels,
  repoListParams,
  repoPath,
  type IsGitFilter,
} from './repo-model';
import { describeBranch } from './git-model';
import { useRefreshRepo } from './useRepoMutations';
import './repositories.css';
import '../projects/projects.css';

const listDefaults = {
  mode: 'detail',
  pageSize: 25,
  filters: { isGit: 'all', tag: '' },
} as const;

type ItemHandlers = {
  onRefresh: (repo: RepoDto) => void;
  onEdit: (repo: RepoDto) => void;
  onUnregister: (repo: RepoDto) => void;
  onInit: (repo: RepoDto) => void;
  refreshing: string | null;
};

function formatUpdated(timestamp: number): string {
  return formatDateTime(timestamp, { dateStyle: 'short', timeStyle: 'short' });
}

/** Git / not a git folder / missing folder, never by colour alone. */
function KindTag({ repo }: { repo: RepoDto }) {
  const kind = repoKind(repo);
  return (
    <Tag
      color={kind === 'git' ? 'processing' : 'default'}
      {...(kind === 'missing' ? { className: 'dwp-repo-tag-missing' } : {})}
    >
      {repoKindLabels[kind]}
    </Tag>
  );
}

/** Current branch and dirty state, only from what the detail view already loaded (no request). */
function CachedBranch({ repo }: { repo: RepoDto }) {
  const target = { kind: 'repo', id: repo.id } as const;
  const status = useQuery({
    queryKey: gitKeys.status(target),
    queryFn: () => getGitStatus(target),
    enabled: false,
  });
  if (!repo.isGit || !status.data) return <Typography.Text type="secondary">—</Typography.Text>;
  return (
    <span className="dwp-repo-branch">
      <code>{describeBranch(status.data.branch)}</code>
      <Tag>{status.data.clean ? 'sạch' : 'có thay đổi'}</Tag>
    </span>
  );
}

function RepoTags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="dwp-project-tags">
      {tags.map((tag) => (
        <Tag key={tag}>{tag}</Tag>
      ))}
    </span>
  );
}

function RepoIdentity({ repo, showPath = true }: { repo: RepoDto; showPath?: boolean }) {
  return (
    <div className="dwp-project-identity">
      <div className="dwp-project-title-row">
        <Button
          type="link"
          className="dwp-project-name"
          onClick={() => navigateTo(repoPath(repo.id))}
        >
          {repo.name}
        </Button>
        <KindTag repo={repo} />
      </div>
      {showPath ? (
        <Typography.Text type="secondary" className="dwp-project-path" title={repo.path}>
          {repo.path}
        </Typography.Text>
      ) : null}
    </div>
  );
}

function RepoMenu({ repo, handlers }: { repo: RepoDto; handlers: ItemHandlers }) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'open', label: 'Mở repository' },
          { key: 'refresh', icon: <ReloadOutlined />, label: 'Làm mới trạng thái' },
          { key: 'edit', icon: <EditOutlined />, label: 'Sửa thông tin' },
          { key: 'unregister', danger: true, label: 'Xóa khỏi danh sách…' },
        ],
        onClick: ({ key }) => {
          if (key === 'open') navigateTo(repoPath(repo.id));
          if (key === 'refresh') handlers.onRefresh(repo);
          if (key === 'edit') handlers.onEdit(repo);
          if (key === 'unregister') handlers.onUnregister(repo);
        },
      }}
    >
      <Button
        type="text"
        size="small"
        icon={<MoreOutlined />}
        aria-label={`Thêm thao tác cho ${repo.name}`}
      />
    </Dropdown>
  );
}

function RepoActions({ repo, handlers }: { repo: RepoDto; handlers: ItemHandlers }) {
  return (
    <div className="dwp-project-actions">
      {repo.exists && !repo.isGit ? (
        <Button size="small" onClick={() => handlers.onInit(repo)}>
          Khởi tạo git (git init)…
        </Button>
      ) : null}
      {!repo.exists ? (
        <Button
          size="small"
          loading={handlers.refreshing === repo.id}
          onClick={() => handlers.onRefresh(repo)}
        >
          Làm mới
        </Button>
      ) : null}
      <Button size="small" onClick={() => navigateTo(repoPath(repo.id))}>
        Mở
      </Button>
      <RepoMenu repo={repo} handlers={handlers} />
    </div>
  );
}

function RepoCard({
  repo,
  size,
  handlers,
}: {
  repo: RepoDto;
  size: ListSize;
  handlers: ItemHandlers;
}) {
  const compact = isCompactSize(size);
  const rich = showsRichDetails(size);
  return (
    <>
      <div className="dwp-project-card-head">
        <span className="dwp-project-card-title">
          <span className="dwp-lv-avatar" aria-hidden="true">
            {repo.name.trim().slice(0, 2) || '?'}
          </span>
          <RepoIdentity repo={repo} showPath={!compact} />
        </span>
        <RepoMenu repo={repo} handlers={handlers} />
      </div>
      <div className="dwp-project-card-meta">
        <CachedBranch repo={repo} />
        {compact ? null : <RepoTags tags={repo.tags} />}
      </div>
      {rich && repo.description ? (
        <Typography.Paragraph type="secondary" className="dwp-project-description">
          {repo.description}
        </Typography.Paragraph>
      ) : null}
      {rich ? (
        <div className="dwp-project-card-meta dwp-project-facts">
          {repo.projects.length > 0 ? (
            <span>Project: {repo.projects.map((project) => project.name).join(', ')}</span>
          ) : null}
          <span>Cập nhật {formatUpdated(repo.updatedAt)}</span>
        </div>
      ) : null}
      {repo.exists && !repo.isGit ? (
        <Button size="small" onClick={() => handlers.onInit(repo)}>
          Khởi tạo git (git init)…
        </Button>
      ) : null}
      {!repo.exists ? (
        <Typography.Text className="dwp-repo-missing-note" role="status">
          Thư mục không còn tồn tại.
        </Typography.Text>
      ) : null}
    </>
  );
}

function RepoRow({ repo, handlers }: { repo: RepoDto; handlers: ItemHandlers }) {
  return (
    <>
      <span className="dwp-project-card-title">
        <span className="dwp-lv-avatar" aria-hidden="true">
          {repo.name.trim().slice(0, 2) || '?'}
        </span>
        <RepoIdentity repo={repo} />
      </span>
      <div className="dwp-project-card-meta">
        <CachedBranch repo={repo} />
        <RepoTags tags={repo.tags} />
      </div>
      <RepoActions repo={repo} handlers={handlers} />
    </>
  );
}

function repoColumns(handlers: ItemHandlers): TableColumnsType<RepoDto> {
  return [
    {
      title: 'Repository',
      key: 'name',
      render: (_value, repo) => <RepoIdentity repo={repo} />,
    },
    {
      title: 'Nhánh',
      key: 'branch',
      width: 170,
      render: (_value, repo) => <CachedBranch repo={repo} />,
    },
    {
      title: 'Tag',
      key: 'tags',
      width: 150,
      render: (_value, repo) => <RepoTags tags={repo.tags} />,
    },
    {
      title: 'Project',
      key: 'projects',
      width: 150,
      responsive: ['xl'],
      render: (_value, repo) =>
        repo.projects.length > 0 ? repo.projects.map((project) => project.name).join(', ') : '—',
    },
    {
      title: 'Cập nhật',
      key: 'updatedAt',
      width: 130,
      render: (_value, repo) => formatUpdated(repo.updatedAt),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 270,
      render: (_value, repo) => <RepoActions repo={repo} handlers={handlers} />,
    },
  ];
}

function readDialogRequest(): 'add' | 'clone' | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('clone') === '1' ? 'clone' : params.get('add') === '1' ? 'add' : null;
}

/**
 * `?add=1` / `?clone=1` (from the command palette) open that dialog once and are then removed from
 * the URL; works on arrival and when the palette is used while the list is already showing.
 */
function useDialogRequest(onRequest: (dialog: 'add' | 'clone') => void) {
  useEffect(() => {
    const check = () => {
      const request = readDialogRequest();
      if (request === null) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('add');
      url.searchParams.delete('clone');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
      noteLocationReplaced();
      onRequest(request);
    };
    check();
    window.addEventListener('popstate', check);
    return () => window.removeEventListener('popstate', check);
  }, [onRequest]);
}

/** /repositories: repositories registered on their own, independent of projects. */
export function RepositoriesScreen() {
  const list = useListView('repositories', listDefaults);
  const [adding, setAdding] = useState(false);
  const [cloning, setCloning] = useState(false);
  useDialogRequest(
    useCallback((dialog) => (dialog === 'add' ? setAdding(true) : setCloning(true)), []),
  );
  const [editing, setEditing] = useState<RepoDto | null>(null);
  const [removing, setRemoving] = useState<RepoDto | null>(null);
  const [initializing, setInitializing] = useState<RepoDto | null>(null);
  const refresh = useRefreshRepo();

  const isGit: IsGitFilter = parseIsGitFilter(list.filter('isGit'));
  const tag = list.filter('tag');
  const search = useDebouncedValue(list.state.search, 300);
  const debouncedTag = useDebouncedValue(tag, 300);
  const { page, pageSize } = list.state;
  const params = useMemo(
    () => repoListParams({ search, isGit, tag: debouncedTag, page, pageSize }),
    [search, isGit, debouncedTag, page, pageSize],
  );
  const query = useQuery({
    queryKey: repoKeys.list(params),
    queryFn: () => listRepos(params),
    placeholderData: keepPreviousData,
  });

  const repos = useMemo(() => query.data?.data ?? [], [query.data]);
  const total = query.data?.total ?? 0;
  const filtering = search.trim() !== '' || isGit !== 'all' || debouncedTag.trim() !== '';

  // A shrinking list (a removal, a filter) must not leave the user on an empty page 7 of 3.
  const { setPage } = list;
  useEffect(() => {
    if (!query.isSuccess || query.isPlaceholderData) return;
    const last = lastPageOf(total, pageSize);
    if (page > last) setPage(last);
  }, [query.isSuccess, query.isPlaceholderData, total, pageSize, page, setPage]);

  const handlers: ItemHandlers = {
    onRefresh: (repo) => refresh.mutate(repo),
    onEdit: setEditing,
    onUnregister: setRemoving,
    onInit: setInitializing,
    refreshing: refresh.isPending ? (refresh.variables?.id ?? null) : null,
  };
  const columns = repoColumns(handlers);

  const addButton = (
    <Button
      type="primary"
      icon={<PlusOutlined aria-hidden="true" />}
      onClick={() => setAdding(true)}
    >
      Thêm repository
    </Button>
  );
  const cloneButton = (
    <Button icon={<CloudDownloadOutlined aria-hidden="true" />} onClick={() => setCloning(true)}>
      Clone từ remote
    </Button>
  );
  const clearFilters = () => list.reset();

  let body;
  if (query.isPending) {
    body = <LoadingState label="Đang tải danh sách repository" />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title="Không tải được danh sách repository"
        description={query.error.message}
        {...(query.error instanceof ApiClientError ? { code: query.error.code } : {})}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (repos.length === 0 && !filtering) {
    body = (
      <EmptyState
        title="Chưa có repository nào"
        description="Thêm một thư mục có sẵn (kể cả thư mục chưa phải git: bạn có thể git init sau) hoặc clone từ remote. Repository độc lập với project."
        action={
          <>
            {addButton} {cloneButton}
          </>
        }
      />
    );
  } else if (repos.length === 0) {
    body = (
      <EmptyState
        title="Không có repository khớp bộ lọc"
        description="Thử đổi từ khóa hoặc bỏ bớt bộ lọc."
        action={<Button onClick={clearFilters}>Xóa bộ lọc</Button>}
      />
    );
  } else {
    body = (
      <div className="dwp-project-groups">
        <ListView
          items={repos}
          getKey={(repo) => repo.id}
          mode={list.mode}
          size={list.state.size}
          label="Danh sách repository"
          columns={columns}
          renderCard={(repo, { size }) => <RepoCard repo={repo} size={size} handlers={handlers} />}
          renderRow={(repo) => <RepoRow repo={repo} handlers={handlers} />}
        />
        <ListPagination
          label="repository"
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
        />
      </div>
    );
  }

  const showToolbar = !query.isPending && !query.isError && (total > 0 || filtering);
  const actions = (
    <>
      {cloneButton}
      {addButton}
    </>
  );

  return (
    <div className="dwp-projects-screen">
      {showToolbar ? (
        <ListToolbar
          label="repository"
          search={{
            value: list.state.search,
            onChange: list.setSearch,
            label: 'Tìm repository',
            placeholder: 'Tìm theo tên, đường dẫn, mô tả…',
          }}
          onReset={clearFilters}
          activeFilters={list.activeFilters}
          mode={list.state.mode}
          effectiveMode={list.mode}
          onModeChange={list.setMode}
          size={list.state.size}
          onSizeChange={list.setSize}
          actions={actions}
          filters={
            <>
              <Select<IsGitFilter>
                aria-label="Lọc theo loại thư mục"
                className="dwp-projects-select"
                value={isGit}
                options={[
                  { value: 'all', label: 'Mọi thư mục' },
                  { value: 'git', label: 'Repository Git' },
                  { value: 'plain', label: 'Không phải git' },
                ]}
                onChange={(value) => list.setFilter('isGit', value === 'all' ? null : value)}
              />
              <Input
                allowClear
                aria-label="Lọc theo tag"
                className="dwp-repo-tag-filter"
                placeholder="Tag"
                value={tag}
                onChange={(event) => list.setFilter('tag', event.target.value || null)}
              />
            </>
          }
        />
      ) : (
        <div className="dwp-projects-toolbar">
          <span className="dwp-projects-toolbar-spacer" />
          {query.isPending || query.isError ? actions : null}
        </div>
      )}
      {showToolbar ? (
        <Typography.Text type="secondary" role="status" className="dwp-projects-count">
          {filtering ? `${total} repository khớp bộ lọc` : `${total} repository`}
        </Typography.Text>
      ) : null}
      <CloneJobsBanner />
      {body}
      {adding ? <AddRepositoryModal onClose={() => setAdding(false)} /> : null}
      {cloning ? <CloneRepoModal onClose={() => setCloning(false)} /> : null}
      {editing ? (
        <EditRepositoryModal key={editing.id} repo={editing} onClose={() => setEditing(null)} />
      ) : null}
      {removing ? (
        <UnregisterRepositoryModal repo={removing} onClose={() => setRemoving(null)} />
      ) : null}
      {initializing ? (
        <InitRepositoryModal repo={initializing} onClose={() => setInitializing(null)} />
      ) : null}
    </div>
  );
}
