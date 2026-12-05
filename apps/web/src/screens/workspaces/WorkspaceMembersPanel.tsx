import { useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Popconfirm, Select, Tag, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  WorkspaceDependencyDto,
  WorkspaceMemberDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import {
  addWorkspaceDependency,
  deleteWorkspaceDependency,
  deleteWorkspaceMember,
  workspaceKeys,
} from '../../api/workspaces';
import { EmptyState, InlineError } from '../../design-system';
import { useT } from '../../i18n';
import { executionPath } from '../executions/ExecutionRow';
import { navigateTo } from '../../shell/navigation';
import { MemberFormModal } from './MemberFormModal';
import { StateBadge } from './StateBadge';
import {
  dependenciesOf,
  describeWorkspaceError,
  diffDependencies,
  liveStateDisplay,
  overrideKeysText,
  readinessLabel,
} from './workspace-model';

type Props = {
  workspaceId: string;
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  status: WorkspaceStatusDto | undefined;
  labelOf: (memberId: string) => string;
  /** Editing is paused while a start/stop is running (the server refuses changes anyway). */
  locked: boolean;
};

/** Member editor: add/edit/remove members and pick, per member, what it depends on. */
export function WorkspaceMembersPanel({
  workspaceId,
  members,
  dependencies,
  status,
  labelOf,
  locked,
}: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<WorkspaceMemberDto | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: workspaceKeys.all });

  const setDependencies = useMutation({
    mutationFn: async ({ memberId, next }: { memberId: string; next: string[] }) => {
      const { add, remove } = diffDependencies(dependenciesOf(memberId, dependencies), next);
      for (const dependsOnMemberId of remove) {
        await deleteWorkspaceDependency(workspaceId, memberId, dependsOnMemberId);
      }
      for (const dependsOnMemberId of add) {
        await addWorkspaceDependency(workspaceId, { memberId, dependsOnMemberId });
      }
    },
    onSettled: () => void refresh(),
  });
  const removeMember = useMutation({
    mutationFn: (member: WorkspaceMemberDto) => deleteWorkspaceMember(workspaceId, member.id),
    onSuccess: async (_unused, member) => {
      await refresh();
      void message.success(t('ws.members.removed', { label: labelOf(member.id) }));
    },
  });

  const failure = setDependencies.isError
    ? describeWorkspaceError(setDependencies.error, labelOf)
    : removeMember.isError
      ? describeWorkspaceError(removeMember.error, labelOf)
      : null;
  const liveOf = (memberId: string) => status?.members.find((item) => item.memberId === memberId);

  return (
    <section className="dwp-exec-panel" aria-labelledby="members-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={2} id="members-heading" className="dwp-exec-heading">
          {t('ws.members.heading', { n: members.length })}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<PlusOutlined aria-hidden="true" />}
          disabled={locked}
          onClick={() => setAdding(true)}
        >
          {t('ws.members.add')}
        </Button>
      </div>
      {locked ? <Typography.Text type="secondary">{t('ws.members.locked')}</Typography.Text> : null}
      {failure ? <InlineError title={failure.title} description={failure.description} /> : null}

      {members.length === 0 ? (
        <EmptyState compact title={t('ws.members.empty')} description={t('ws.members.emptyHint')} />
      ) : (
        <ul className="dwp-exec-list" aria-label={t('ws.members.listAria')}>
          {members.map((member) => {
            const live = liveOf(member.id);
            const others = members.filter((other) => other.id !== member.id);
            return (
              <li key={member.id} className="dwp-exec-row dwp-ws-member">
                <div className="dwp-exec-row-main">
                  <strong>{labelOf(member.id)}</strong>
                  <div className="dwp-exec-row-meta">
                    <Tag>{member.role}</Tag>
                    <span>{readinessLabel(member.readiness)}</span>
                    {live ? <StateBadge display={liveStateDisplay(live.state)} /> : null}
                    {live?.executionId ? (
                      <Button
                        type="link"
                        className="dwp-exec-link"
                        onClick={() => navigateTo(executionPath(live.executionId as string))}
                      >
                        {t('ws.members.viewExecution')}
                        <span className="dwp-visually-hidden">
                          {t('ws.members.viewExecutionOf', { label: labelOf(member.id) })}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                  <span className="dwp-ws-override-line">
                    {t('ws.members.override')}{' '}
                    <code>{overrideKeysText(member.envOverrideKeys)}</code>
                    {member.envOverrideKeys.length > 0 ? t('ws.members.overrideHidden') : ''}
                  </span>
                  <div className="dwp-ws-deps-editor">
                    <label htmlFor={`deps-${member.id}`} className="dwp-ws-deps-label">
                      {t('ws.members.depsLabel')}
                    </label>
                    <Select
                      id={`deps-${member.id}`}
                      mode="multiple"
                      allowClear
                      className="dwp-ws-deps-select"
                      placeholder={t('ws.members.depsPlaceholder')}
                      disabled={locked || others.length === 0}
                      loading={
                        setDependencies.isPending &&
                        setDependencies.variables?.memberId === member.id
                      }
                      value={dependenciesOf(member.id, dependencies)}
                      options={others.map((other) => ({
                        value: other.id,
                        label: labelOf(other.id),
                      }))}
                      showSearch={{ optionFilterProp: 'label' }}
                      onChange={(next: string[]) =>
                        setDependencies.mutate({ memberId: member.id, next })
                      }
                    />
                  </div>
                </div>
                <div className="dwp-ws-actions">
                  <Button
                    icon={<EditOutlined aria-hidden="true" />}
                    aria-label={t('ws.members.editAria', { label: labelOf(member.id) })}
                    disabled={locked}
                    onClick={() => setEditing(member)}
                  />
                  <Popconfirm
                    title={t('ws.members.removeTitle', { label: labelOf(member.id) })}
                    description={t('ws.members.removeDesc')}
                    okText={t('ws.members.removeOk')}
                    cancelText={t('ws.members.removeCancel')}
                    okButtonProps={{ danger: true }}
                    disabled={locked}
                    onConfirm={() => removeMember.mutate(member)}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined aria-hidden="true" />}
                      aria-label={t('ws.members.removeAria', { label: labelOf(member.id) })}
                      disabled={locked}
                    />
                  </Popconfirm>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {adding ? (
        <MemberFormModal workspaceId={workspaceId} onClose={() => setAdding(false)} />
      ) : null}
      {editing ? (
        <MemberFormModal
          workspaceId={workspaceId}
          member={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
