import { useMemo } from 'react';
import {
  CopyOutlined,
  EditOutlined,
  InboxOutlined,
  MoreOutlined,
  PushpinFilled,
  PushpinOutlined,
  StarFilled,
  StarOutlined,
} from '@ant-design/icons';
import { Button, Dropdown, Tag, Tooltip, Typography } from 'antd';
import type { ProjectListItemDto } from '@dwp/contracts';
import type { ProjectFlag } from '../../api/projects';
import { TruncatedText, type FieldContext, type ListField } from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { ProjectQuickActions } from './ProjectQuickActions';

// The field registry of the Projects list (docs/design/10-layout-redesign.md §C2). Cards, rows and
// table columns all read it, so the density decides how much of each project is shown:
//   small  : name, marks that are on, run/stop as icons, menu
//   normal : + stack, tags (2 and "+n"), mark toggles, labelled buttons
//   large  : + all tags, path (shortened), default port, relative update, description (1 line), action count
//   huge   : + full path, absolute update and creation date, description (3 lines), action names

export type ItemHandlers = {
  onFlag: (project: ProjectListItemDto, flag: ProjectFlag, value: boolean) => void;
  onDuplicate: (project: ProjectListItemDto) => void;
};

export const detailPath = (project: ProjectListItemDto): string =>
  `/projects/${encodeURIComponent(project.id)}`;

/** "/home/me/…/deep/project" for a path longer than `max`: keeps both ends, drops the middle. */
export function shortenMiddle(path: string, max: number): string {
  if (path.length <= max) return path;
  const keep = Math.max(2, max - 1);
  const head = Math.ceil(keep * 0.4);
  const tail = keep - head;
  return `${path.slice(0, head)}…${path.slice(path.length - tail)}`;
}

const SHORT_PATH_LENGTH = 44;
const TAGS_AT_NORMAL = 2;
const ACTION_CHIPS_MAX = 6;

function ProjectAvatar({ project }: { project: ProjectListItemDto }) {
  return (
    <span className="dwp-lv-avatar" aria-hidden="true">
      {project.name.trim().slice(0, 2) || '?'}
    </span>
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
  const { t } = useT();
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'open', label: t('projects.menu.open') },
          { key: 'edit', icon: <EditOutlined />, label: t('projects.menu.edit') },
          { key: 'duplicate', icon: <CopyOutlined />, label: t('projects.menu.duplicate') },
          {
            key: 'archive',
            icon: <InboxOutlined />,
            label: t(project.archived ? 'projects.menu.unarchive' : 'projects.menu.archive'),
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
        aria-label={t('projects.menu.more', { name: project.name })}
      />
    </Dropdown>
  );
}

function Dash() {
  return <Typography.Text type="secondary">—</Typography.Text>;
}

function TagList({ tags, limit }: { tags: string[]; limit: number }) {
  const { t } = useT();
  if (tags.length === 0) return null;
  const shown = tags.slice(0, limit);
  const rest = tags.length - shown.length;
  return (
    <span className="dwp-project-tags">
      {shown.map((tag) => (
        <Tag key={tag}>
          <TruncatedText text={tag} copyable={false} />
        </Tag>
      ))}
      {rest > 0 ? (
        <Typography.Text type="secondary" title={tags.slice(limit).join(', ')}>
          {t('projects.tags.more', { n: rest })}
        </Typography.Text>
      ) : null}
    </span>
  );
}

function Flags({
  project,
  onFlag,
  full,
}: {
  project: ProjectListItemDto;
  onFlag: (flag: ProjectFlag, value: boolean) => void;
  /** Normal density and up: both toggles. Small: only the marks that are on. */
  full: boolean;
}) {
  const { t } = useT();
  const favorite = full || project.favorite;
  const pinned = full || project.pinned;
  if (!favorite && !pinned) return null;
  return (
    <span className="dwp-project-flags">
      {favorite ? (
        <Tooltip
          title={t(project.favorite ? 'projects.flag.unfavorite' : 'projects.flag.favorite')}
        >
          <Button
            type="text"
            size="small"
            aria-pressed={project.favorite}
            aria-label={t('projects.flag.favoriteOf', { name: project.name })}
            icon={project.favorite ? <StarFilled /> : <StarOutlined />}
            onClick={() => onFlag('favorite', !project.favorite)}
          />
        </Tooltip>
      ) : null}
      {pinned ? (
        <Tooltip title={t(project.pinned ? 'projects.flag.unpin' : 'projects.flag.pin')}>
          <Button
            type="text"
            size="small"
            aria-pressed={project.pinned}
            aria-label={t('projects.flag.pinOf', { name: project.name })}
            icon={project.pinned ? <PushpinFilled /> : <PushpinOutlined />}
            onClick={() => onFlag('pin', !project.pinned)}
          />
        </Tooltip>
      ) : null}
    </span>
  );
}

function Updated({
  project,
  tier,
  bare,
}: {
  project: ProjectListItemDto;
  tier: number;
  /** In a table the column header already says "Updated": show the value alone. */
  bare: boolean;
}) {
  const { t } = useT();
  const updated = (when: string) => (bare ? when : t('projects.fact.updated', { when }));
  if (tier < 4) {
    return (
      <span title={formatDateTime(project.updatedAt)}>
        {updated(formatRelativeTime(project.updatedAt))}
      </span>
    );
  }
  const absolute = { dateStyle: 'short', timeStyle: 'short' } as const;
  return (
    <span className="dwp-project-dates">
      <span>{updated(formatDateTime(project.updatedAt, absolute))}</span>
      <span>
        {t('projects.fact.created', { when: formatDateTime(project.createdAt, absolute) })}
      </span>
    </span>
  );
}

function ActionNames({ project, tier }: { project: ProjectListItemDto; tier: number }) {
  const { t } = useT();
  if (tier < 4) return <span>{t('projects.fact.actions', { n: project.actions.length })}</span>;
  if (project.actions.length === 0) return <span>{t('projects.fact.actions', { n: 0 })}</span>;
  const shown = project.actions.slice(0, ACTION_CHIPS_MAX);
  const rest = project.actions.length - shown.length;
  return (
    <span className="dwp-project-tags">
      {shown.map((action) => (
        <Tag key={action.id}>
          <TruncatedText text={action.name} copyable={false} />
        </Tag>
      ))}
      {rest > 0 ? (
        <Typography.Text type="secondary">
          {t('projects.actions.more', { n: rest })}
        </Typography.Text>
      ) : null}
    </span>
  );
}

/** The registry, in the order of the table columns. Labels follow the language in effect. */
export function useProjectFields(handlers: ItemHandlers): ListField<ProjectListItemDto>[] {
  const { t } = useT();
  const { onFlag, onDuplicate } = handlers;
  return useMemo(() => {
    const flag = (project: ProjectListItemDto) => (name: ProjectFlag, value: boolean) =>
      onFlag(project, name, value);
    const table = (context: FieldContext) => context.mode === 'detail';
    const fields: ListField<ProjectListItemDto>[] = [
      {
        id: 'name',
        label: t('projects.field.name'),
        minTier: 1,
        priority: 5,
        width: 210,
        required: true,
        sortKey: 'name',
        role: 'primary',
        render: (project, context) => (
          <span className="dwp-project-title-row">
            <ProjectAvatar project={project} />
            <Button
              type="link"
              className="dwp-project-name"
              onClick={() => navigateTo(detailPath(project))}
            >
              {/* Until the path has a line of its own it is the name's popup. */}
              <TruncatedText
                text={project.name}
                {...(context.tier < 3 ? { tip: project.path } : {})}
                focusable={false}
                copyable={false}
              />
            </Button>
            {project.archived ? <Tag>{t('projects.archivedTag')}</Tag> : null}
          </span>
        ),
      },
      {
        id: 'flags',
        label: t('projects.field.flags'),
        minTier: 1,
        priority: 4,
        width: 80,
        role: 'primary',
        // Small: only marks that are on. An element that renders nothing would still count as a field.
        render: (project, context) =>
          context.tier < 2 && !project.favorite && !project.pinned ? null : (
            <Flags project={project} onFlag={flag(project)} full={context.tier >= 2} />
          ),
      },
      {
        id: 'stack',
        label: t('projects.field.stack'),
        minTier: 2,
        priority: 4,
        width: 130,
        role: 'meta',
        render: (project, context) => {
          const label = [project.language, project.framework].filter(Boolean).join(' · ');
          if (label) return <span>{label}</span>;
          return table(context) ? <Dash /> : null;
        },
      },
      {
        id: 'tags',
        label: t('projects.field.tags'),
        minTier: 2,
        priority: 4,
        width: 150,
        role: 'meta',
        render: (project, context) =>
          project.tags.length === 0 ? (
            table(context) ? (
              <Dash />
            ) : null
          ) : (
            <TagList
              tags={project.tags}
              limit={context.tier >= 3 ? project.tags.length : TAGS_AT_NORMAL}
            />
          ),
      },
      {
        id: 'path',
        label: t('projects.field.path'),
        minTier: 3,
        priority: 2,
        width: 190,
        role: 'block',
        render: (project, context) => (
          <TruncatedText
            className="dwp-project-path"
            text={context.tier >= 4 ? project.path : shortenMiddle(project.path, SHORT_PATH_LENGTH)}
            tip={project.path}
            lines={context.tier >= 4 && !table(context) ? 2 : 1}
            mono
            secondary
          />
        ),
      },
      {
        id: 'description',
        label: t('projects.field.description'),
        minTier: 3,
        priority: 1,
        width: 200,
        role: 'block',
        render: (project, context) =>
          project.description ? (
            <TruncatedText
              className="dwp-project-desc"
              text={project.description}
              lines={context.tier >= 4 && !table(context) ? 3 : 1}
              secondary
            />
          ) : table(context) ? (
            <Dash />
          ) : null,
      },
      {
        id: 'port',
        label: t('projects.field.port'),
        minTier: 3,
        priority: 2,
        width: 80,
        role: 'fact',
        render: (project, context) =>
          table(context) ? (
            (project.defaultPort ?? <Dash />)
          ) : (
            <span>{t('projects.fact.port', { port: project.defaultPort ?? '—' })}</span>
          ),
      },
      {
        id: 'updatedAt',
        label: t('projects.field.updated'),
        minTier: 3,
        priority: 3,
        width: 150,
        sortKey: 'updatedAt',
        role: 'fact',
        render: (project, context) => (
          <Updated project={project} tier={context.tier} bare={table(context)} />
        ),
      },
      {
        id: 'actionList',
        label: t('projects.field.actionList'),
        minTier: 3,
        priority: 1,
        width: 130,
        role: 'fact',
        render: (project, context) => <ActionNames project={project} tier={context.tier} />,
      },
      {
        id: 'actions',
        label: t('projects.field.actions'),
        minTier: 1,
        priority: 5,
        width: 230,
        required: true,
        role: 'actions',
        render: (project, context) => (
          <span className="dwp-project-actions">
            <ProjectQuickActions
              projectId={project.id}
              projectName={project.name}
              actions={project.actions}
              iconOnly={context.tier === 1}
            />
            <ProjectMenu
              project={project}
              onFlag={flag(project)}
              onDuplicate={() => onDuplicate(project)}
            />
          </span>
        ),
      },
    ];
    return fields;
  }, [t, onFlag, onDuplicate]);
}
