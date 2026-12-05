import { useMemo } from 'react';
import { ArrowRightOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import type { WorkspaceDto, WorkspaceStatusDto } from '@dwp/contracts';
import {
  FieldDash,
  inTable,
  TruncatedText,
  type FieldContext,
  type ListField,
} from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { StateBadge } from './StateBadge';
import { shortWorkspaceId } from './workspace-list-model';
import { summarizeWorkspace, workspacePath } from './workspace-model';

// The field registry of the Workspaces list (docs/design/10-layout-redesign.md §C2):
//   small  : name, overall state, open as an icon, edit, delete
//   normal : + member count (and how many run)
//   large  : + description (1 line), relative update
//   huge   : + description (3 lines), absolute update and creation, shared env profile, short id

export type WorkspaceStatusView = { data: WorkspaceStatusDto | undefined; failed: boolean };

export type WorkspaceHandlers = {
  statusOf: (id: string) => WorkspaceStatusView;
  onEdit: (workspace: WorkspaceDto) => void;
  onDelete: (workspace: WorkspaceDto) => void;
};

function State({ status }: { status: WorkspaceStatusView }) {
  const { t } = useT();
  const summary = summarizeWorkspace(status.data);
  if (summary) return <StateBadge display={summary} />;
  return (
    <Typography.Text type="secondary">
      {status.failed ? t('workspaces.fact.failed') : t('workspaces.fact.reading')}
    </Typography.Text>
  );
}

function Members({ status }: { status: WorkspaceStatusView }) {
  const { t } = useT();
  const summary = summarizeWorkspace(status.data);
  if (!summary) return <span>{status.failed ? '—' : t('workspaces.fact.reading')}</span>;
  const running =
    summary.total > 0 && summary.key !== 'unconfigured'
      ? ` · ${t('workspaces.fact.running', { n: summary.running })}`
      : '';
  return (
    <span>
      {t('workspaces.fact.members', { n: summary.total })}
      {running}
    </span>
  );
}

function Updated({ workspace, context }: { workspace: WorkspaceDto; context: FieldContext }) {
  const { t } = useT();
  const table = inTable(context);
  const label = (key: 'workspaces.fact.updated' | 'workspaces.fact.created', when: string) =>
    table && key === 'workspaces.fact.updated' ? when : t(key, { when });
  if (context.tier < 4) {
    return (
      <span title={formatDateTime(workspace.updatedAt)}>
        {label('workspaces.fact.updated', formatRelativeTime(workspace.updatedAt))}
      </span>
    );
  }
  const absolute = { dateStyle: 'short', timeStyle: 'short' } as const;
  return (
    <span className="dwp-ws-stackcell">
      <span>{label('workspaces.fact.updated', formatDateTime(workspace.updatedAt, absolute))}</span>
      <span>{label('workspaces.fact.created', formatDateTime(workspace.createdAt, absolute))}</span>
    </span>
  );
}

/** The registry, in the order of the table columns. Labels follow the language in effect. */
export function useWorkspaceFields(handlers: WorkspaceHandlers): ListField<WorkspaceDto>[] {
  const { t } = useT();
  const { statusOf, onEdit, onDelete } = handlers;
  return useMemo(
    (): ListField<WorkspaceDto>[] => [
      {
        id: 'name',
        label: t('workspaces.field.name'),
        minTier: 1,
        priority: 5,
        width: 220,
        required: true,
        sortKey: 'name',
        role: 'primary',
        render: (workspace) => (
          <Button
            type="link"
            className="dwp-exec-link"
            onClick={() => navigateTo(workspacePath(workspace.id))}
          >
            <TruncatedText text={workspace.name} focusable={false} copyable={false} />
          </Button>
        ),
      },
      {
        id: 'state',
        label: t('workspaces.field.state'),
        minTier: 1,
        priority: 5,
        width: 170,
        role: 'primary',
        render: (workspace) => <State status={statusOf(workspace.id)} />,
      },
      {
        id: 'members',
        label: t('workspaces.field.members'),
        minTier: 2,
        priority: 4,
        width: 170,
        role: 'meta',
        render: (workspace) => <Members status={statusOf(workspace.id)} />,
      },
      {
        id: 'description',
        label: t('workspaces.field.description'),
        minTier: 3,
        priority: 2,
        width: 260,
        role: 'block',
        render: (workspace, context) =>
          workspace.description ? (
            <TruncatedText
              className="dwp-ws-description"
              text={workspace.description}
              lines={context.tier >= 4 && !inTable(context) ? 3 : 1}
              secondary
            />
          ) : inTable(context) ? (
            <FieldDash />
          ) : null,
      },
      {
        id: 'updatedAt',
        label: t('workspaces.field.updated'),
        minTier: 3,
        priority: 3,
        width: 160,
        sortKey: 'updatedAt',
        role: 'fact',
        render: (workspace, context) => <Updated workspace={workspace} context={context} />,
      },
      {
        id: 'sharedEnv',
        label: t('workspaces.field.sharedEnv'),
        minTier: 4,
        priority: 1,
        width: 170,
        role: 'fact',
        render: (workspace, context) =>
          workspace.sharedEnvProfileId ? (
            <code className="dwp-ws-code">
              <TruncatedText text={workspace.sharedEnvProfileId} />
            </code>
          ) : inTable(context) ? (
            <FieldDash />
          ) : null,
      },
      {
        id: 'id',
        label: t('workspaces.field.id'),
        minTier: 4,
        priority: 1,
        width: 110,
        role: 'fact',
        render: (workspace, context) => (
          <span title={workspace.id}>
            {inTable(context)
              ? shortWorkspaceId(workspace.id)
              : t('workspaces.fact.id', { id: shortWorkspaceId(workspace.id) })}
          </span>
        ),
      },
      {
        id: 'actions',
        label: t('workspaces.field.actions'),
        minTier: 1,
        priority: 5,
        width: 190,
        required: true,
        role: 'actions',
        render: (workspace, context) => (
          <div className="dwp-ws-actions">
            <Button
              aria-label={t('workspaces.openOf', { name: workspace.name })}
              icon={context.tier === 1 ? <ArrowRightOutlined aria-hidden="true" /> : undefined}
              {...(context.tier === 1 ? { title: t('workspaces.open') } : {})}
              onClick={() => navigateTo(workspacePath(workspace.id))}
            >
              {context.tier === 1 ? null : t('workspaces.open')}
            </Button>
            <Button
              icon={<EditOutlined aria-hidden="true" />}
              aria-label={t('workspaces.editOf', { name: workspace.name })}
              onClick={() => onEdit(workspace)}
            />
            <Button
              danger
              icon={<DeleteOutlined aria-hidden="true" />}
              aria-label={t('workspaces.deleteOf', { name: workspace.name })}
              onClick={() => onDelete(workspace)}
            />
          </div>
        ),
      },
    ],
    [t, statusOf, onEdit, onDelete],
  );
}
