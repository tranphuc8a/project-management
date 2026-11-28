import { Button, Dropdown, Popover, Tag, Tooltip, Typography } from 'antd';
import {
  ArrowLeftOutlined,
  BranchesOutlined,
  EditOutlined,
  EllipsisOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { GitStatus, RepoDto } from '@dwp/contracts';
import { PageActions, PageSummary } from '../../design-system';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { describeBranch, groupStatus } from './git-model';
import { repoKind, repoKindLabels } from './repo-model';
import './repositories.css';

const LIST_PATH = '/repositories';

export type RepoBarGit = {
  status: GitStatus;
  fetching: boolean;
  onRefresh: () => void;
  onSync: () => void;
  onOpenBranches: () => void;
};

export type RepoBarManage = {
  onEdit: () => void;
  onRemove: () => void;
  onRefreshRecord: () => void;
  refreshing: boolean;
};

/**
 * The one bar of the Repository page (docs/design/10 §D1). It does not draw a bar of its own: its
 * pieces go into the page bar (the name and Git state after the title, the buttons on the right),
 * so the page keeps a single 36px strip above the tabs. The record's path, description, tags and
 * projects are behind the info button; edit and remove are behind the menu.
 */
export function RepoBar({
  repo,
  git,
  manage,
}: {
  repo: RepoDto;
  git?: RepoBarGit | undefined;
  manage: RepoBarManage;
}) {
  const { t } = useT();
  const kind = repoKind(repo);
  const grouped = git ? groupStatus(git.status) : null;
  const branch = git?.status.branch ?? null;

  const info = (
    <dl className="dwp-repo-info">
      <dt>{t('repo.info.path')}</dt>
      <dd>
        <Typography.Text code copyable className="dwp-project-path">
          {repo.path}
        </Typography.Text>
      </dd>
      {repo.description ? (
        <>
          <dt>{t('repo.info.description')}</dt>
          <dd>{repo.description}</dd>
        </>
      ) : null}
      {repo.tags.length > 0 ? (
        <>
          <dt>{t('repo.info.tags')}</dt>
          <dd className="dwp-project-tags" aria-label={t('repo.info.tagsAria')}>
            {repo.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </dd>
        </>
      ) : null}
      {repo.projects.length > 0 ? (
        <>
          <dt>{t('repo.info.projects')}</dt>
          <dd>
            {repo.projects.map((project, index) => (
              <span key={project.id}>
                {index > 0 ? ', ' : null}
                <Button
                  type="link"
                  size="small"
                  onClick={() => navigateTo(`/projects/${encodeURIComponent(project.id)}`)}
                >
                  {project.name}
                </Button>
              </span>
            ))}
          </dd>
        </>
      ) : null}
    </dl>
  );

  return (
    <>
      <PageSummary>
        <span className="dwp-repobar">
          <Tooltip title={t('repo.bar.back')}>
            <Button
              size="small"
              type="text"
              icon={<ArrowLeftOutlined aria-hidden="true" />}
              aria-label={t('repo.bar.back')}
              onClick={() => navigateTo(LIST_PATH)}
            />
          </Tooltip>
          <span className="dwp-repobar-name" title={repo.name}>
            {repo.name}
          </span>
          <Tag
            color={kind === 'git' ? 'processing' : 'default'}
            {...(kind === 'missing' ? { className: 'dwp-repo-tag-missing' } : {})}
          >
            {repoKindLabels[kind]}
          </Tag>
          {git && branch ? (
            <>
              <Tooltip title={t('repo.bar.openBranches')}>
                <Button
                  size="small"
                  type="text"
                  className="dwp-repobar-branch"
                  icon={<BranchesOutlined aria-hidden="true" />}
                  aria-label={t('repo.bar.branchAria', { name: describeBranch(branch) })}
                  onClick={git.onOpenBranches}
                >
                  <code>{describeBranch(branch)}</code>
                </Button>
              </Tooltip>
              {branch.ahead > 0 ? (
                <Tag
                  className="dwp-repobar-chip"
                  aria-label={t('repo.bar.ahead', { n: branch.ahead })}
                >
                  ↑ {branch.ahead}
                </Tag>
              ) : null}
              {branch.behind > 0 ? (
                <Tag
                  className="dwp-repobar-chip"
                  aria-label={t('repo.bar.behind', { n: branch.behind })}
                >
                  ↓ {branch.behind}
                </Tag>
              ) : null}
              <span className="dwp-repobar-extra" role="status">
                {git.status.clean || !grouped
                  ? t('repo.bar.clean')
                  : t('repo.bar.changes', {
                      staged: grouped.staged.length,
                      unstaged: grouped.unstaged.length,
                      untracked: grouped.untracked.length,
                      conflicts: grouped.conflict.length,
                    })}
              </span>
            </>
          ) : null}
        </span>
      </PageSummary>
      <PageActions>
        <span className="dwp-repobar-actions">
          {git ? (
            <>
              <Tooltip title={t('repo.bar.refresh')}>
                <Button
                  size="small"
                  type="text"
                  icon={<ReloadOutlined aria-hidden="true" />}
                  loading={git.fetching}
                  aria-label={t('repo.bar.refresh')}
                  onClick={git.onRefresh}
                />
              </Tooltip>
              <Button
                size="small"
                icon={<SyncOutlined aria-hidden="true" />}
                aria-haspopup="dialog"
                onClick={git.onSync}
              >
                {t('repo.bar.sync')}
                {branch && (branch.ahead > 0 || branch.behind > 0) ? (
                  <span className="dwp-repobar-sync-badge">
                    {branch.ahead > 0 ? ` ↑${branch.ahead}` : ''}
                    {branch.behind > 0 ? ` ↓${branch.behind}` : ''}
                  </span>
                ) : null}
              </Button>
            </>
          ) : null}
          <Popover
            trigger="click"
            placement="bottomRight"
            title={t('repo.info.title')}
            content={info}
          >
            {/* No Tooltip here: it would sit on top of the popover this button opens. */}
            <Button
              size="small"
              type="text"
              icon={<InfoCircleOutlined aria-hidden="true" />}
              title={t('repo.info.title')}
              aria-label={t('repo.info.title')}
            />
          </Popover>
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: 'edit',
                  icon: <EditOutlined aria-hidden="true" />,
                  label: t('repo.menu.edit'),
                },
                {
                  key: 'refresh',
                  icon: <ReloadOutlined aria-hidden="true" />,
                  label: t('repo.menu.refreshRecord'),
                },
                { type: 'divider' },
                { key: 'remove', danger: true, label: t('repo.menu.remove') },
              ],
              onClick: ({ key }) => {
                if (key === 'edit') manage.onEdit();
                else if (key === 'refresh') manage.onRefreshRecord();
                else if (key === 'remove') manage.onRemove();
              },
            }}
          >
            <Button
              size="small"
              type="text"
              icon={<EllipsisOutlined aria-hidden="true" />}
              loading={manage.refreshing}
              aria-label={t('repo.menu.aria')}
            />
          </Dropdown>
        </span>
      </PageActions>
    </>
  );
}
