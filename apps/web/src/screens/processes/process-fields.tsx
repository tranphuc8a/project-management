import { useMemo } from 'react';
import { BorderOutlined, LockOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import type { ProcessDto } from '@dwp/contracts';
import {
  FieldDash,
  TruncatedText,
  VisuallyHidden,
  inTable,
  type FieldContext,
  type ListField,
} from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { formatDuration } from '../executions/execution-state';
import { ProcessStatusBadge, ProtectedBadge } from './ProcessBadges';
import { canStop, commandLine, formatBytes, processTitle, stopBlockReason } from './process-model';

// The field registry of the Processes list (docs/design/10-layout-redesign.md §C2). The density
// decides how much of each process is shown:
//   small  : name + pid, status, stop as an icon
//   normal : + RSS, project, details button, stop with its label
//   large  : + CPU time, user, threads, parent pid, start time
//   huge   : + full command line (2 lines), kernel state, execution link, root pid and depth, why it was lost

export type ProcessHandlers = {
  projectName: (id: string) => string;
  onOpen: (process: ProcessDto) => void;
  onStop: (process: ProcessDto) => void;
};

/** A table cell for a value the process may not have (a lost process has no ppid, cpu…). */
const empty = (context: FieldContext) => (inTable(context) ? <FieldDash /> : null);

function Identity({
  process,
  onOpen,
  tier,
}: {
  process: ProcessDto;
  onOpen: () => void;
  tier: number;
}) {
  const { t } = useT();
  const title = processTitle(process);
  return (
    <span
      className="dwp-pp-cell dwp-pp-depth"
      // Children are indented under their parent: one step of the spacing scale per level.
      style={{ paddingInlineStart: `calc(var(--dwp-space-3) * ${process.depth})` }}
    >
      <span className="dwp-pp-title-row">
        <Button
          type="link"
          className="dwp-pp-link"
          onClick={onOpen}
          aria-label={t('processes.open', { pid: process.pid, title })}
        >
          {/* Until the command line has a field of its own it is the name's popup. */}
          <TruncatedText
            text={title}
            {...(tier < 4 ? { tip: commandLine(process) } : {})}
            focusable={false}
            copyable={false}
          />
        </Button>
        <span className="dwp-pp-pid">{t('processes.fact.pid', { pid: process.pid })}</span>
      </span>
    </span>
  );
}

function Actions({
  process,
  tier,
  onOpen,
  onStop,
}: {
  process: ProcessDto;
  tier: number;
  onOpen: () => void;
  onStop: () => void;
}) {
  const { t } = useT();
  const reason = stopBlockReason(process);
  const label = t('processes.stopOf', { pid: process.pid, title: processTitle(process) });
  return (
    <span className="dwp-pp-actions">
      {tier >= 2 ? (
        <Button
          size="small"
          onClick={onOpen}
          aria-label={t('processes.detailOf', { pid: process.pid })}
        >
          {t('processes.detail')}
        </Button>
      ) : null}
      {canStop(process) ? (
        <Button
          size="small"
          danger
          icon={<BorderOutlined aria-hidden="true" />}
          onClick={onStop}
          aria-label={label}
        >
          {tier >= 2 ? t('processes.stop') : null}
        </Button>
      ) : (
        <Tooltip title={reason}>
          <span className="dwp-pp-blocked">
            {tier >= 2 ? t('processes.cannotStop') : <LockOutlined aria-hidden="true" />}
            <VisuallyHidden>
              {tier >= 2 ? ': ' : `${t('processes.cannotStop')}: `}
              {reason}
            </VisuallyHidden>
          </span>
        </Tooltip>
      )}
    </span>
  );
}

function Relation({
  process,
  projectName,
}: {
  process: ProcessDto;
  projectName: (id: string) => string;
}) {
  const { t } = useT();
  if (!process.projectId) return null;
  const id = process.projectId;
  return (
    <Button
      type="link"
      className="dwp-pp-link"
      onClick={() => navigateTo(`/projects/${encodeURIComponent(id)}`)}
      aria-label={t('processes.openProject', { name: projectName(id) })}
    >
      <TruncatedText text={projectName(id)} focusable={false} copyable={false} />
    </Button>
  );
}

/** The registry, in the order of the table columns. Labels follow the language in effect. */
export function useProcessFields(handlers: ProcessHandlers): ListField<ProcessDto>[] {
  const { t } = useT();
  const { projectName, onOpen, onStop } = handlers;
  return useMemo(() => {
    const fields: ListField<ProcessDto>[] = [
      {
        id: 'process',
        label: t('processes.field.process'),
        minTier: 1,
        priority: 5,
        width: 230,
        required: true,
        role: 'primary',
        render: (process, context) => (
          <Identity process={process} onOpen={() => onOpen(process)} tier={context.tier} />
        ),
      },
      {
        id: 'status',
        label: t('processes.field.status'),
        minTier: 1,
        priority: 5,
        width: 190,
        role: 'primary',
        render: (process) => (
          <span className="dwp-pp-badges">
            <ProcessStatusBadge status={process.status} />
            {process.protected ? <ProtectedBadge /> : null}
          </span>
        ),
      },
      {
        id: 'rss',
        label: t('processes.field.rss'),
        minTier: 2,
        priority: 3,
        width: 100,
        role: 'fact',
        render: (process, context) => {
          const size = formatBytes(process.rssBytes);
          return <span>{inTable(context) ? size : t('processes.fact.rss', { size })}</span>;
        },
      },
      {
        id: 'relation',
        label: t('processes.field.relation'),
        minTier: 2,
        priority: 3,
        width: 150,
        role: 'meta',
        render: (process, context) =>
          process.projectId ? (
            <Relation process={process} projectName={projectName} />
          ) : (
            empty(context)
          ),
      },
      {
        id: 'cpu',
        label: t('processes.field.cpu'),
        minTier: 3,
        priority: 2,
        width: 100,
        role: 'fact',
        render: (process, context) => {
          if (process.cpuTimeMs === null) return empty(context);
          const time = formatDuration(process.cpuTimeMs);
          return <span>{inTable(context) ? time : t('processes.fact.cpu', { time })}</span>;
        },
      },
      {
        id: 'user',
        label: t('processes.field.user'),
        minTier: 3,
        priority: 2,
        width: 100,
        role: 'fact',
        render: (process, context) =>
          process.user ? (
            <span>
              {inTable(context) ? process.user : t('processes.fact.user', { user: process.user })}
            </span>
          ) : (
            empty(context)
          ),
      },
      {
        id: 'threads',
        label: t('processes.field.threads'),
        minTier: 3,
        priority: 1,
        width: 80,
        role: 'fact',
        render: (process, context) =>
          process.threads === null ? (
            empty(context)
          ) : (
            <span>
              {inTable(context)
                ? process.threads
                : t('processes.fact.threads', { n: process.threads })}
            </span>
          ),
      },
      {
        id: 'ppid',
        label: t('processes.field.ppid'),
        minTier: 3,
        priority: 1,
        width: 100,
        role: 'fact',
        render: (process, context) =>
          process.ppid === null ? (
            empty(context)
          ) : (
            <span>
              {inTable(context) ? process.ppid : t('processes.fact.ppid', { ppid: process.ppid })}
            </span>
          ),
      },
      {
        id: 'startedAt',
        label: t('processes.field.startedAt'),
        minTier: 3,
        priority: 2,
        width: 160,
        role: 'fact',
        render: (process, context) => {
          const when =
            context.tier >= 4
              ? formatDateTime(process.startedAt)
              : formatRelativeTime(process.startedAt);
          return (
            <span title={formatDateTime(process.startedAt)}>
              {inTable(context) ? when : t('processes.fact.started', { when })}
            </span>
          );
        },
      },
      {
        id: 'command',
        label: t('processes.field.command'),
        minTier: 4,
        priority: 1,
        width: 320,
        role: 'block',
        render: (process, context) => (
          <TruncatedText
            text={commandLine(process)}
            lines={inTable(context) ? 1 : 2}
            mono
            secondary
          />
        ),
      },
      {
        id: 'kernel',
        label: t('processes.field.kernel'),
        minTier: 4,
        priority: 1,
        width: 110,
        role: 'fact',
        render: (process, context) =>
          process.kernelState === null ? (
            empty(context)
          ) : (
            <span>
              {inTable(context)
                ? process.kernelState
                : t('processes.fact.kernel', { state: process.kernelState })}
            </span>
          ),
      },
      {
        id: 'execution',
        label: t('processes.field.execution'),
        minTier: 4,
        priority: 1,
        width: 120,
        role: 'fact',
        render: (process, context) =>
          process.executionId ? (
            <Button
              type="link"
              className="dwp-pp-link"
              onClick={() =>
                navigateTo(`/executions/${encodeURIComponent(process.executionId as string)}`)
              }
              aria-label={t('processes.openExecution', { pid: process.pid })}
            >
              {t('processes.executionLink')}
            </Button>
          ) : (
            empty(context)
          ),
      },
      {
        id: 'root',
        label: t('processes.field.root'),
        minTier: 4,
        priority: 1,
        width: 150,
        role: 'fact',
        render: (process, context) =>
          process.rootPid === null ? (
            empty(context)
          ) : (
            <span>{t('processes.fact.root', { pid: process.rootPid, depth: process.depth })}</span>
          ),
      },
      {
        id: 'lost',
        label: t('processes.field.lost'),
        minTier: 4,
        priority: 1,
        width: 220,
        role: 'block',
        render: (process, context) =>
          process.lostReason ? (
            <TruncatedText text={process.lostReason} lines={inTable(context) ? 1 : 2} secondary />
          ) : (
            empty(context)
          ),
      },
      {
        id: 'actions',
        label: t('processes.field.actions'),
        minTier: 1,
        priority: 5,
        width: 190,
        required: true,
        role: 'actions',
        render: (process, context) => (
          <Actions
            process={process}
            tier={context.tier}
            onOpen={() => onOpen(process)}
            onStop={() => onStop(process)}
          />
        ),
      },
    ];
    return fields;
  }, [t, projectName, onOpen, onStop]);
}
