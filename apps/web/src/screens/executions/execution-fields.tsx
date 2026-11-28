import { useMemo } from 'react';
import { Button, Typography } from 'antd';
import type { ExecutionDto } from '@dwp/contracts';
import { FieldDash, inTable, type FieldContext, type ListField } from '../../design-system';
import { formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { shortId } from './execution-list-model';
import {
  describeCommand,
  displayDuration,
  formatDuration,
  formatTimestamp,
  isActiveState,
} from './execution-state';
import { executionPath } from './ExecutionRow';
import { StopExecutionButton } from './StopExecutionButton';

// The field registry of the Executions lists (docs/design/10-layout-redesign.md §C2). The queue and
// the history draw cards, rows and table columns from it, so the density decides how much of each
// execution is shown:
//   small  : action + state, relative time, cancel as an icon (queue)
//   normal : + project, duration, cancel with its label
//   large  : + absolute time, command (1 line), attempt n/max, exit code
//   huge   : + command (2 lines), queued/started/ended, signal and time limit, rerun link, short id

export type ExecutionHandlers = {
  projectName: (id: string) => string;
  /** Without it the registry has no actions column (the history only opens details). */
  onCancel?: ((execution: ExecutionDto) => void) | undefined;
  cancellingId?: string | null | undefined;
};

const whenOf = (execution: ExecutionDto): number => execution.startedAt ?? execution.queuedAt;

function When({ execution, context }: { execution: ExecutionDto; context: FieldContext }) {
  const { t } = useT();
  const when = whenOf(execution);
  const absolute = formatTimestamp(when);
  const value = context.tier >= 3 ? absolute : formatRelativeTime(when);
  const text = inTable(context)
    ? value
    : t(execution.startedAt ? 'executions.fact.started' : 'executions.fact.queued', {
        when: value,
      });
  return <span title={context.tier >= 3 ? undefined : absolute}>{text}</span>;
}

function Times({ execution }: { execution: ExecutionDto }) {
  const { t } = useT();
  return (
    <span className="dwp-exec-stackcell">
      <span>{t('executions.fact.queuedAt', { when: formatTimestamp(execution.queuedAt) })}</span>
      {execution.startedAt !== null ? (
        <span>
          {t('executions.fact.startedAt', { when: formatTimestamp(execution.startedAt) })}
        </span>
      ) : null}
      {execution.endedAt !== null ? (
        <span>{t('executions.fact.endedAt', { when: formatTimestamp(execution.endedAt) })}</span>
      ) : null}
    </span>
  );
}

function Links({ execution }: { execution: ExecutionDto }) {
  const { t } = useT();
  return (
    <span className="dwp-exec-stackcell">
      {execution.rerunOf ? (
        <Button
          type="link"
          className="dwp-exec-link"
          aria-label={t('executions.openRerun', { id: execution.rerunOf })}
          onClick={() => navigateTo(executionPath(execution.rerunOf as string))}
        >
          {t('executions.fact.rerunOf', { id: shortId(execution.rerunOf) })}
        </Button>
      ) : null}
      <Typography.Text type="secondary" title={execution.id}>
        {t('executions.fact.id', { id: shortId(execution.id) })}
      </Typography.Text>
    </span>
  );
}

/** The registry, in the order of the table columns. Labels follow the language in effect. */
export function useExecutionFields(handlers: ExecutionHandlers): ListField<ExecutionDto>[] {
  const { t } = useT();
  const { projectName, onCancel, cancellingId } = handlers;
  return useMemo(() => {
    const fields: ListField<ExecutionDto>[] = [
      {
        id: 'action',
        label: t('executions.field.action'),
        minTier: 1,
        priority: 5,
        width: 190,
        required: true,
        role: 'primary',
        render: (execution) => (
          <Button
            type="link"
            className="dwp-exec-link"
            onClick={() => navigateTo(executionPath(execution.id))}
            aria-label={t('executions.open', {
              name: execution.actionName,
              when: formatTimestamp(whenOf(execution)),
            })}
          >
            {execution.actionName}
          </Button>
        ),
      },
      {
        id: 'state',
        label: t('executions.field.state'),
        minTier: 1,
        priority: 5,
        width: 150,
        role: 'primary',
        render: (execution) => <ExecutionStatus state={execution.state} />,
      },
      {
        id: 'project',
        label: t('executions.field.project'),
        minTier: 2,
        priority: 3,
        width: 140,
        role: 'meta',
        render: (execution) => <span>{projectName(execution.projectId)}</span>,
      },
      {
        id: 'when',
        label: t('executions.field.when'),
        minTier: 1,
        priority: 4,
        width: 160,
        role: 'fact',
        render: (execution, context) => <When execution={execution} context={context} />,
      },
      {
        id: 'duration',
        label: t('executions.field.duration'),
        minTier: 2,
        priority: 3,
        width: 100,
        role: 'fact',
        render: (execution) => <span>{displayDuration(execution)}</span>,
      },
      {
        id: 'attempt',
        label: t('executions.field.attempt'),
        minTier: 3,
        priority: 2,
        width: 80,
        role: 'fact',
        render: (execution, context) => (
          <span>
            {inTable(context)
              ? `${execution.attempt}/${execution.maxAttempts}`
              : t('executions.fact.attempt', { n: execution.attempt, max: execution.maxAttempts })}
          </span>
        ),
      },
      {
        id: 'exit',
        label: t('executions.field.exit'),
        minTier: 3,
        priority: 2,
        width: 70,
        role: 'fact',
        render: (execution, context) =>
          execution.exitCode === null ? (
            inTable(context) ? (
              <FieldDash />
            ) : null
          ) : (
            <span>
              {inTable(context)
                ? execution.exitCode
                : t('executions.fact.exit', { code: execution.exitCode })}
            </span>
          ),
      },
      {
        id: 'command',
        label: t('executions.field.command'),
        minTier: 3,
        priority: 1,
        width: 260,
        role: 'block',
        render: (execution, context) => (
          <Typography.Text
            type="secondary"
            className="dwp-exec-cmd"
            title={describeCommand(execution.command)}
            style={{ ['--dwp-exec-lines' as string]: context.tier >= 4 ? 2 : 1 }}
          >
            {describeCommand(execution.command)}
          </Typography.Text>
        ),
      },
      {
        id: 'times',
        label: t('executions.field.times'),
        minTier: 4,
        priority: 1,
        width: 230,
        role: 'fact',
        render: (execution) => <Times execution={execution} />,
      },
      {
        id: 'signal',
        label: t('executions.field.signal'),
        minTier: 4,
        priority: 1,
        width: 150,
        role: 'fact',
        render: (execution, context) => {
          if (execution.signal === null && execution.timeoutMs === null) {
            return inTable(context) ? <FieldDash /> : null;
          }
          return (
            <span className="dwp-exec-stackcell">
              {execution.signal ? (
                <span>{t('executions.fact.signal', { signal: execution.signal })}</span>
              ) : null}
              {execution.timeoutMs !== null ? (
                <span>
                  {t('executions.fact.timeout', { time: formatDuration(execution.timeoutMs) })}
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'links',
        label: t('executions.field.links'),
        minTier: 4,
        priority: 1,
        width: 170,
        role: 'fact',
        render: (execution) => <Links execution={execution} />,
      },
    ];
    if (onCancel) {
      fields.push({
        id: 'actions',
        label: t('executions.field.actions'),
        minTier: 1,
        priority: 5,
        width: 110,
        required: true,
        role: 'actions',
        render: (execution, context) =>
          isActiveState(execution.state) ? (
            <StopExecutionButton
              execution={execution}
              size="small"
              loading={cancellingId === execution.id}
              ariaLabel={t('executions.cancelOf', { name: execution.actionName })}
              onStop={() => onCancel(execution)}
            >
              {context.tier === 1 ? null : t('executions.cancel')}
            </StopExecutionButton>
          ) : null,
      });
    }
    return fields;
  }, [t, projectName, onCancel, cancellingId]);
}
