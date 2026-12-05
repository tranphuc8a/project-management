import { describeError, formatDateTime, translate, useT } from '../../i18n';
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
  TruncatedText,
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
  const { t } = useT();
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
      <Tag>{status.data.clean ? t('rr.list.clean') : t('rr.list.dirty')}</Tag>
    </span>
  );
}

function RepoTags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="dwp-project-tags">
      {tags.map((tag) => (
        <Tag key={tag}>
          <TruncatedText text={tag} copyable={false} />
        </Tag>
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
          <TruncatedText text={repo.name} focusable={false} copyable={false} />
        </Button>
        <KindTag repo={repo} />
      </div>
      {showPath ? <TruncatedText text={repo.path} mono secondary /> : null}
    </div>
  );
}

function RepoMenu({ repo, handlers }: { repo: RepoDto; handlers: ItemHandlers }) {
  const { t } = useT();
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'open', label: t('rr.list.menu.open') },
          { key: 'refresh', icon: <ReloadOutlined />, label: t('rr.list.menu.refresh') },
          { key: 'edit', icon: <EditOutlined />, label: t('rr.list.menu.edit') },
          { key: 'unregister', danger: true, label: t('rr.list.menu.unregister') },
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
        aria-label={t('rr.list.menu.more', { name: repo.name })}
      />
    </Dropdown>
  );
}

function RepoActions({ repo, handlers }: { repo: RepoDto; handlers: ItemHandlers }) {
  const { t } = useT();
  return (
    <div className="dwp-project-actions">
      {repo.exists && !repo.isGit ? (
        <Button size="small" onClick={() => handlers.onInit(repo)}>
          {t('rr.list.initGit')}
        </Button>
      ) : null}
      {!repo.exists ? (
        <Button
          size="small"
          loading={handlers.refreshing === repo.id}
          onClick={() => handlers.onRefresh(repo)}
        >
          {t('rr.list.refresh')}
        </Button>
      ) : null}
      <Button size="small" onClick={() => navigateTo(repoPath(repo.id))}>
        {t('rr.list.open')}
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
  const { t } = useT();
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
            <span>
              {t('rr.list.facts.project', {
                names: repo.projects.map((project) => project.name).join(', '),
              })}
            </span>
          ) : null}
          <span>{t('rr.list.facts.updated', { time: formatUpdated(repo.updatedAt) })}</span>
        </div>
      ) : null}
      {repo.exists && !repo.isGit ? (
        <Button size="small" onClick={() => handlers.onInit(repo)}>
          {t('rr.list.initGit')}
        </Button>
      ) : null}
      {!repo.exists ? (
        <Typography.Text className="dwp-repo-missing-note" role="status">
          {t('rr.list.missingNote')}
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
      title: translate('rr.list.col.repo'),
      key: 'name',
      render: (_value, repo) => <RepoIdentity repo={repo} />,
    },
    {
      title: translate('rr.list.col.branch'),
      key: 'branch',
      width: 170,
      render: (_value, repo) => <CachedBranch repo={repo} />,
    },
    {
      title: translate('rr.list.col.tags'),
      key: 'tags',
      width: 150,
      render: (_value, repo) => <RepoTags tags={repo.tags} />,
    },
    {
      title: translate('rr.list.col.projects'),
      key: 'projects',
      width: 150,
      responsive: ['xl'],
      render: (_value, repo) =>
        repo.projects.length > 0 ? repo.projects.map((project) => project.name).join(', ') : '—',
    },
    {
      title: translate('rr.list.col.updated'),
      key: 'updatedAt',
      width: 130,
      render: (_value, repo) => formatUpdated(repo.updatedAt),
    },
    {
      title: translate('rr.list.col.actions'),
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
  const { t } = useT();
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
      {t('rr.list.add')}
    </Button>
  );
  const cloneButton = (
    <Button icon={<CloudDownloadOutlined aria-hidden="true" />} onClick={() => setCloning(true)}>
      {t('rr.list.clone')}
    </Button>
  );
  const clearFilters = () => list.reset();

  let body;
  if (query.isPending) {
    body = <LoadingState label={t('rr.list.loading')} />;
  } else if (query.isError) {
    body = (
      <ErrorState
        title={t('rr.list.loadError')}
        description={describeError(query.error).description}
        {...(query.error instanceof ApiClientError ? { code: query.error.code } : {})}
        onRetry={() => void query.refetch()}
      />
    );
  } else if (repos.length === 0 && !filtering) {
    body = (
      <EmptyState
        title={t('rr.list.empty.title')}
        description={t('rr.list.empty.desc')}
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
        title={t('rr.list.noMatch.title')}
        description={t('rr.list.noMatch.desc')}
        action={<Button onClick={clearFilters}>{t('rr.list.clearFilters')}</Button>}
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
          label={t('rr.list.label')}
          columns={columns}
          renderCard={(repo, { size }) => <RepoCard repo={repo} size={size} handlers={handlers} />}
          renderRow={(repo) => <RepoRow repo={repo} handlers={handlers} />}
        />
        <ListPagination
          label={t('rr.list.noun')}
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
          label={t('rr.list.noun')}
          search={{
            value: list.state.search,
            onChange: list.setSearch,
            label: t('rr.list.search.label'),
            placeholder: t('rr.list.search.placeholder'),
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
                aria-label={t('rr.list.filter.kind')}
                className="dwp-projects-select"
                value={isGit}
                options={[
                  { value: 'all', label: t('rr.list.filter.all') },
                  { value: 'git', label: t('rr.list.filter.git') },
                  { value: 'plain', label: t('rr.list.filter.plain') },
                ]}
                onChange={(value) => list.setFilter('isGit', value === 'all' ? null : value)}
              />
              <Input
                allowClear
                aria-label={t('rr.list.filter.tag')}
                className="dwp-repo-tag-filter"
                placeholder={t('rr.list.filter.tagPlaceholder')}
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
          {filtering ? t('rr.list.countFiltered', { n: total }) : t('rr.list.count', { n: total })}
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
