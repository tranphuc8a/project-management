import { useMemo } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { Button, Tag, Typography } from 'antd';
import type { WorkflowDto, WorkflowRunDto } from '@dwp/contracts';
import {
  FieldDash,
  inTable,
  TruncatedText,
  type FieldContext,
  type ListField,
} from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { formatDuration, formatTimestamp } from '../executions/execution-state';
import { StateBadge } from '../workspaces/StateBadge';
import { shortId } from './workflow-list-model';
import { runStateDisplay, triggerLabel, workflowPath, workflowRunPath } from './workflow-model';

// The field registries of the Workflows screen (docs/design/10-layout-redesign.md §C2). Workflows
// and their runs draw cards, rows and table columns from them:
//   workflows  small: name (+ template mark) and run / edit / delete as icons
//              normal: + node count, project, labelled Run button
//              large : + description (1 line), relative update
//              huge  : + description (3 lines), absolute update and creation, short id
//   runs       small: workflow, state, relative queue time
//              normal: + duration, trigger
//              large : + absolute queue time, error (1 line)
//              huge  : + queued/started/ended, run id and workflow id

export type WorkflowHandlers = {
  projectLabel: (workflow: WorkflowDto) => string;
  onRun: (workflow: WorkflowDto) => void;
  onDelete: (workflow: WorkflowDto) => void;
  runningId: string | null;
};

function Updated({ workflow, context }: { workflow: WorkflowDto; context: FieldContext }) {
  const { t } = useT();
  const bare = inTable(context);
  const label = (when: string) => (bare ? when : t('workflows.fact.updated', { when }));
  if (context.tier < 4) {
    return (
      <span title={formatDateTime(workflow.updatedAt)}>
        {label(formatRelativeTime(workflow.updatedAt))}
      </span>
    );
  }
  const absolute = { dateStyle: 'short', timeStyle: 'short' } as const;
  return (
    <span className="dwp-wf-stackcell">
      <span>{label(formatDateTime(workflow.updatedAt, absolute))}</span>
      <span>
        {t('workflows.fact.created', { when: formatDateTime(workflow.createdAt, absolute) })}
      </span>
    </span>
  );
}

/** The workflow registry, in the order of the table columns. */
export function useWorkflowFields(handlers: WorkflowHandlers): ListField<WorkflowDto>[] {
  const { t } = useT();
  const { projectLabel, onRun, onDelete, runningId } = handlers;
  return useMemo(
    () => [
      {
        id: 'name',
        label: t('workflows.field.name'),
        minTier: 1,
        priority: 5,
        width: 220,
        required: true,
        role: 'primary',
        render: (workflow) => (
          <span className="dwp-project-title-row">
            <Button
              type="link"
              className="dwp-exec-link"
              onClick={() => navigateTo(workflowPath(workflow.id))}
            >
              <TruncatedText text={workflow.name} focusable={false} copyable={false} />
            </Button>
            {workflow.isTemplate ? (
              <Tag icon={<FileTextOutlined aria-hidden="true" />}>{t('workflows.template')}</Tag>
            ) : null}
          </span>
        ),
      },
      {
        id: 'nodes',
        label: t('workflows.field.nodes'),
        minTier: 2,
        priority: 4,
        width: 80,
        role: 'meta',
        render: (workflow, context) => (
          <span>
            {inTable(context)
              ? workflow.definition.nodes.length
              : t('workflows.fact.nodes', { n: workflow.definition.nodes.length })}
          </span>
        ),
      },
      {
        id: 'project',
        label: t('workflows.field.project'),
        minTier: 2,
        priority: 4,
        width: 150,
        role: 'meta',
        render: (workflow, context) => (
          <TruncatedText
            text={
              inTable(context)
                ? projectLabel(workflow)
                : t('workflows.fact.project', { value: projectLabel(workflow) })
            }
          />
        ),
      },
      {
        id: 'description',
        label: t('workflows.field.description'),
        minTier: 3,
        priority: 2,
        width: 240,
        role: 'block',
        render: (workflow, context) =>
          workflow.description ? (
            <TruncatedText
              className="dwp-wf-description dwp-wf-clamp"
              text={workflow.description}
              lines={context.tier >= 4 && !inTable(context) ? 3 : 1}
              secondary
            />
          ) : inTable(context) ? (
            <FieldDash />
          ) : null,
      },
      {
        id: 'updatedAt',
        label: t('workflows.field.updated'),
        minTier: 3,
        priority: 3,
        width: 160,
        role: 'fact',
        render: (workflow, context) => <Updated workflow={workflow} context={context} />,
      },
      {
        id: 'ids',
        label: t('workflows.field.id'),
        minTier: 4,
        priority: 1,
        width: 120,
        role: 'fact',
        render: (workflow) => (
          <Typography.Text type="secondary" title={workflow.id}>
            {t('workflows.fact.id', { id: shortId(workflow.id) })}
          </Typography.Text>
        ),
      },
      {
        id: 'actions',
        label: t('workflows.field.actions'),
        minTier: 1,
        priority: 5,
        width: 230,
        required: true,
        role: 'actions',
        render: (workflow, context) => (
          <span className="dwp-wf-actions">
            <Button
              type="primary"
              icon={<CaretRightOutlined aria-hidden="true" />}
              loading={runningId === workflow.id}
              aria-label={t('workflows.runOf', { name: workflow.name })}
              onClick={() => onRun(workflow)}
            >
              {context.tier === 1 ? null : t('workflows.run')}
            </Button>
            <Button
              icon={<EditOutlined aria-hidden="true" />}
              aria-label={t('workflows.editOf', { name: workflow.name })}
              onClick={() => navigateTo(workflowPath(workflow.id))}
            />
            <Button
              danger
              icon={<DeleteOutlined aria-hidden="true" />}
              aria-label={t('workflows.deleteOf', { name: workflow.name })}
              onClick={() => onDelete(workflow)}
            />
          </span>
        ),
      },
    ],
    [t, projectLabel, onRun, onDelete, runningId],
  );
}

function Stamps({ run }: { run: WorkflowRunDto }) {
  const { t } = useT();
  return (
    <span className="dwp-wf-stackcell">
      <span>{t('workflows.runfact.queuedAt', { when: formatTimestamp(run.queuedAt) })}</span>
      {run.startedAt !== null ? (
        <span>{t('workflows.runfact.startedAt', { when: formatTimestamp(run.startedAt) })}</span>
      ) : null}
      {run.endedAt !== null ? (
        <span>{t('workflows.runfact.endedAt', { when: formatTimestamp(run.endedAt) })}</span>
      ) : null}
    </span>
  );
}

/** The run-history registry, in the order of the table columns. */
export function useRunFields(): ListField<WorkflowRunDto>[] {
  const { t } = useT();
  return useMemo(
    () => [
      {
        id: 'workflow',
        label: t('workflows.runfield.workflow'),
        minTier: 1,
        priority: 5,
        width: 200,
        required: true,
        role: 'primary',
        render: (run) => (
          <Button
            type="link"
            className="dwp-exec-link"
            onClick={() => navigateTo(workflowRunPath(run.id))}
          >
            <TruncatedText text={run.workflowName} focusable={false} copyable={false} />
            <span className="dwp-visually-hidden">
              {t('workflows.runfact.view', { id: run.id })}
            </span>
          </Button>
        ),
      },
      {
        id: 'state',
        label: t('workflows.runfield.state'),
        minTier: 1,
        priority: 5,
        width: 150,
        role: 'primary',
        render: (run) => <StateBadge display={runStateDisplay(run.state)} />,
      },
      {
        id: 'queuedAt',
        label: t('workflows.runfield.queued'),
        minTier: 1,
        priority: 4,
        width: 160,
        role: 'fact',
        render: (run, context) => {
          const value =
            context.tier >= 3 ? formatTimestamp(run.queuedAt) : formatRelativeTime(run.queuedAt);
          return (
            <span title={context.tier >= 3 ? undefined : formatTimestamp(run.queuedAt)}>
              {inTable(context) ? value : t('workflows.runfact.queued', { when: value })}
            </span>
          );
        },
      },
      {
        id: 'duration',
        label: t('workflows.runfield.duration'),
        minTier: 2,
        priority: 3,
        width: 100,
        role: 'fact',
        render: (run) => {
          return (
            <span>
              {run.startedAt !== null && run.endedAt !== null
                ? formatDuration(run.endedAt - run.startedAt)
                : '—'}
            </span>
          );
        },
      },
      {
        id: 'trigger',
        label: t('workflows.runfield.trigger'),
        minTier: 2,
        priority: 3,
        width: 120,
        role: 'fact',
        render: (run, context) => (
          <span>
            {inTable(context)
              ? triggerLabel(run.trigger)
              : t('workflows.runfact.trigger', { value: triggerLabel(run.trigger) })}
          </span>
        ),
      },
      {
        id: 'error',
        label: t('workflows.runfield.error'),
        minTier: 3,
        priority: 2,
        width: 240,
        role: 'block',
        render: (run, context) =>
          run.error ? (
            <TruncatedText
              className="dwp-wf-description dwp-wf-clamp"
              text={run.error}
              lines={context.tier >= 4 && !inTable(context) ? 3 : 1}
              secondary
            />
          ) : inTable(context) ? (
            <FieldDash />
          ) : null,
      },
      {
        id: 'times',
        label: t('workflows.runfield.times'),
        minTier: 4,
        priority: 1,
        width: 230,
        role: 'fact',
        render: (run) => <Stamps run={run} />,
      },
      {
        id: 'ids',
        label: t('workflows.runfield.ids'),
        minTier: 4,
        priority: 1,
        width: 130,
        role: 'fact',
        render: (run) => (
          <Typography.Text type="secondary" title={run.id}>
            {t('workflows.runfact.run', { id: shortId(run.id) })}
          </Typography.Text>
        ),
      },
    ],
    [t],
  );
}
