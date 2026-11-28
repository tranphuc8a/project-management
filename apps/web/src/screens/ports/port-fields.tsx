import { useMemo } from 'react';
import { DeleteOutlined, EditOutlined, EyeOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import type { PortBindingDto, PortListenerDto } from '@dwp/contracts';
import { FieldDash, inTable, type FieldContext, type ListField } from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { OwnerBadge, ProcessStatusBadge } from '../processes/ProcessBadges';
import { describeOwner, ownerKind, ownerName } from './port-model';

// The field registries of the Ports screen (docs/design/10-layout-redesign.md §C2).
// Listeners:
//   small  : port + owner name (program and script), "view in Processes" as an icon
//   normal : + address and family, pid with who owns it (managed / not / unknown), project of the binding
//   large  : + binding label, user, state of the owner process
//   huge   : + full command line, execution/action of the owner
// Bindings:
//   small  : port + target, edit and delete as icons
//   normal : + label
//   large  : + update time (relative)
//   huge   : + creation and update time (absolute), id

const empty = (context: FieldContext) => (inTable(context) ? <FieldDash /> : null);

export type ListenerHandlers = { projectName: (id: string) => string };

/** The registry of the listening ports, in the order of the table columns. */
export function useListenerFields(handlers: ListenerHandlers): ListField<PortListenerDto>[] {
  const { t } = useT();
  const { projectName } = handlers;
  return useMemo(() => {
    const fields: ListField<PortListenerDto>[] = [
      {
        id: 'port',
        label: t('ports.field.port'),
        minTier: 1,
        priority: 5,
        width: 90,
        required: true,
        role: 'primary',
        render: (listener, context) => (
          <span className="dwp-pp-port-number">
            {inTable(context) ? listener.port : t('ports.fact.port', { port: listener.port })}
          </span>
        ),
      },
      {
        id: 'process',
        label: t('ports.field.process'),
        minTier: 1,
        priority: 5,
        width: 160,
        role: 'primary',
        render: (listener, context) => {
          if (listener.owner) {
            return (
              <Typography.Text className="dwp-pp-owner-name" title={describeOwner(listener.owner)}>
                {ownerName(listener.owner)}
              </Typography.Text>
            );
          }
          return listener.pid !== null ? (
            <span className="dwp-pp-pid">{t('ports.fact.pid', { pid: listener.pid })}</span>
          ) : (
            empty(context)
          );
        },
      },
      {
        id: 'address',
        label: t('ports.field.address'),
        minTier: 2,
        priority: 4,
        width: 150,
        role: 'meta',
        render: (listener) => (
          <span className="dwp-pp-cell">
            <span>{listener.address}</span>
            <span className="dwp-pp-pid">{listener.family}</span>
          </span>
        ),
      },
      {
        id: 'owner',
        label: t('ports.field.owner'),
        minTier: 2,
        priority: 4,
        width: 200,
        role: 'meta',
        render: (listener) => (
          <span className="dwp-pp-badges">
            <OwnerBadge kind={ownerKind(listener.owner)} />
            {listener.pid !== null ? (
              <span className="dwp-pp-pid">{t('ports.fact.pid', { pid: listener.pid })}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'bindings',
        label: t('ports.field.bindings'),
        minTier: 2,
        priority: 3,
        width: 170,
        role: 'fact',
        render: (listener, context) => {
          if (listener.bindings.length === 0) return empty(context);
          // Normal density names the project; large and up add the binding's own label.
          const names = listener.bindings.map(
            (binding) =>
              `${projectName(binding.projectId)}${context.tier >= 3 && binding.label ? ` · ${binding.label}` : ''}`,
          );
          return inTable(context) ? (
            <span className="dwp-pp-cell">
              {names.map((name, index) => (
                <span key={listener.bindings[index]?.id ?? index}>{name}</span>
              ))}
            </span>
          ) : (
            <span>{t('ports.fact.boundTo', { value: names.join(', ') })}</span>
          );
        },
      },
      {
        id: 'user',
        label: t('ports.field.user'),
        minTier: 3,
        priority: 2,
        width: 100,
        role: 'fact',
        render: (listener, context) => {
          const user = listener.owner?.user;
          if (!user) return empty(context);
          return <span>{inTable(context) ? user : t('ports.fact.user', { user })}</span>;
        },
      },
      {
        id: 'state',
        label: t('ports.field.state'),
        minTier: 3,
        priority: 2,
        width: 170,
        role: 'fact',
        render: (listener, context) =>
          listener.owner ? <ProcessStatusBadge status={listener.owner.status} /> : empty(context),
      },
      {
        id: 'args',
        label: t('ports.field.args'),
        minTier: 4,
        priority: 1,
        width: 300,
        role: 'block',
        render: (listener, context) =>
          listener.owner ? (
            <Typography.Text
              type="secondary"
              className="dwp-pp-command"
              title={describeOwner(listener.owner)}
            >
              {describeOwner(listener.owner)}
            </Typography.Text>
          ) : (
            empty(context)
          ),
      },
      {
        id: 'links',
        label: t('ports.field.links'),
        minTier: 4,
        priority: 1,
        width: 200,
        role: 'fact',
        render: (listener, context) => {
          const owner = listener.owner;
          if (!owner || (!owner.executionId && !owner.actionId)) return empty(context);
          return (
            <span className="dwp-pp-cell">
              {owner.executionId ? (
                <Button
                  type="link"
                  className="dwp-pp-link"
                  onClick={() =>
                    navigateTo(`/executions/${encodeURIComponent(owner.executionId as string)}`)
                  }
                >
                  {t('ports.fact.execution', { id: owner.executionId.slice(0, 8) })}
                </Button>
              ) : null}
              {owner.actionId ? (
                <Typography.Text type="secondary" title={owner.actionId}>
                  {t('ports.fact.action', { id: owner.actionId.slice(0, 8) })}
                </Typography.Text>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'actions',
        label: t('ports.field.actions'),
        minTier: 1,
        priority: 5,
        width: 190,
        required: true,
        role: 'actions',
        render: (listener, context) => {
          const pid = listener.owner?.pid ?? listener.pid;
          if (pid === null) return empty(context);
          return (
            <Button
              size="small"
              icon={context.tier === 1 ? <EyeOutlined aria-hidden="true" /> : undefined}
              onClick={() => navigateTo(`/processes?pid=${pid}`)}
              aria-label={t('ports.viewProcessOf', { pid, port: listener.port })}
            >
              {context.tier === 1 ? null : t('ports.viewProcess')}
            </Button>
          );
        },
      },
    ];
    return fields;
  }, [t, projectName]);
}

export type BindingHandlers = {
  target: (binding: PortBindingDto) => string;
  onEdit: (binding: PortBindingDto) => void;
  onDelete: (binding: PortBindingDto) => void;
};

/** The registry of the port ↔ project/action bindings. */
export function useBindingFields(handlers: BindingHandlers): ListField<PortBindingDto>[] {
  const { t } = useT();
  const { target, onEdit, onDelete } = handlers;
  return useMemo(() => {
    const fields: ListField<PortBindingDto>[] = [
      {
        id: 'port',
        label: t('ports.bindingField.port'),
        minTier: 1,
        priority: 5,
        width: 90,
        required: true,
        role: 'primary',
        render: (binding, context) => (
          <span className="dwp-pp-port-number">
            {inTable(context) ? binding.port : t('ports.fact.port', { port: binding.port })}
          </span>
        ),
      },
      {
        id: 'target',
        label: t('ports.bindingField.target'),
        minTier: 1,
        priority: 5,
        width: 240,
        role: 'primary',
        render: (binding) => <span>{target(binding)}</span>,
      },
      {
        id: 'label',
        label: t('ports.bindingField.label'),
        minTier: 2,
        priority: 4,
        width: 160,
        role: 'meta',
        render: (binding, context) =>
          binding.label ? (
            <Typography.Text type="secondary">{binding.label}</Typography.Text>
          ) : (
            empty(context)
          ),
      },
      {
        id: 'updatedAt',
        label: t('ports.bindingField.updated'),
        minTier: 3,
        priority: 3,
        width: 150,
        role: 'fact',
        render: (binding, context) => {
          const absolute = formatDateTime(binding.updatedAt);
          const when = formatRelativeTime(binding.updatedAt);
          return (
            <span title={absolute}>
              {inTable(context) ? when : t('ports.bindingFact.updated', { when })}
            </span>
          );
        },
      },
      {
        id: 'times',
        label: t('ports.bindingField.times'),
        minTier: 4,
        priority: 1,
        width: 230,
        role: 'fact',
        render: (binding) => (
          <span className="dwp-pp-cell">
            <span>
              {t('ports.bindingFact.updatedAt', { when: formatDateTime(binding.updatedAt) })}
            </span>
            <span>
              {t('ports.bindingFact.created', { when: formatDateTime(binding.createdAt) })}
            </span>
          </span>
        ),
      },
      {
        id: 'ids',
        label: t('ports.bindingField.id'),
        minTier: 4,
        priority: 1,
        width: 120,
        role: 'fact',
        render: (binding) => (
          <Typography.Text type="secondary" title={binding.id}>
            {t('ports.bindingFact.id', { id: binding.id.slice(0, 8) })}
          </Typography.Text>
        ),
      },
      {
        id: 'actions',
        label: t('ports.bindingField.actions'),
        minTier: 1,
        priority: 5,
        width: 150,
        required: true,
        role: 'actions',
        render: (binding, context) => (
          <span className="dwp-pp-actions">
            <Button
              size="small"
              icon={<EditOutlined aria-hidden="true" />}
              aria-label={t('ports.editOf', { port: binding.port, target: target(binding) })}
              onClick={() => onEdit(binding)}
            >
              {context.tier === 1 ? null : t('ports.edit')}
            </Button>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined aria-hidden="true" />}
              aria-label={t('ports.removeOf', { port: binding.port, target: target(binding) })}
              onClick={() => onDelete(binding)}
            >
              {context.tier === 1 ? null : t('ports.remove')}
            </Button>
          </span>
        ),
      },
    ];
    return fields;
  }, [t, target, onEdit, onDelete]);
}
