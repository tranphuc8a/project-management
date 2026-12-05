import { BorderOutlined } from '@ant-design/icons';
import { Alert, Button, Drawer, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProcessDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { getProcess, processKeys } from '../../api/processes';
import { describeError, useT } from '../../i18n';
import { ErrorState, LoadingState } from '../../design-system';
import { formatDuration, formatTimestamp } from '../executions/execution-state';
import { navigateTo } from '../../shell/navigation';
import {
  canStop,
  commandLine,
  formatBytes,
  processStatusDescription,
  processTitle,
  stopBlockReason,
} from './process-model';
import { ProcessStatusBadge, ProtectedBadge } from './ProcessBadges';
import './processes.css';

type Props = {
  pid: number;
  narrow: boolean;
  pollMs: number | false;
  projectName: (id: string) => string;
  onClose: () => void;
  onSelectPid: (pid: number) => void;
  onStop: (process: ProcessDto) => void;
};

function Facts({
  process,
  projectName,
}: {
  process: ProcessDto;
  projectName: (id: string) => string;
}) {
  const { t } = useT();
  return (
    <dl className="dwp-pp-facts">
      <dt>{t('pp.d.fPid')}</dt>
      <dd>{process.pid}</dd>
      <dt>{t('pp.d.fPpid')}</dt>
      <dd>{process.ppid ?? '—'}</dd>
      <dt>{t('pp.d.fUser')}</dt>
      <dd>{process.user ?? '—'}</dd>
      <dt>{t('pp.d.fStarted')}</dt>
      <dd>{formatTimestamp(process.startedAt)}</dd>
      <dt>{t('pp.d.fKernel')}</dt>
      <dd>{process.kernelState ?? '—'}</dd>
      <dt>{t('pp.d.fCpu')}</dt>
      <dd>{process.cpuTimeMs === null ? '—' : formatDuration(process.cpuTimeMs)}</dd>
      <dt>{t('pp.d.fRss')}</dt>
      <dd>{formatBytes(process.rssBytes)}</dd>
      <dt>{t('pp.d.fThreads')}</dt>
      <dd>{process.threads ?? '—'}</dd>
      <dt>{t('pp.d.fProject')}</dt>
      <dd>
        {process.projectId ? (
          <Button
            type="link"
            className="dwp-pp-link"
            onClick={() =>
              navigateTo(`/projects/${encodeURIComponent(process.projectId as string)}`)
            }
          >
            {projectName(process.projectId)}
          </Button>
        ) : (
          '—'
        )}
      </dd>
      <dt>{t('pp.d.fExecution')}</dt>
      <dd>
        {process.executionId ? (
          <Button
            type="link"
            className="dwp-pp-link"
            onClick={() =>
              navigateTo(`/executions/${encodeURIComponent(process.executionId as string)}`)
            }
          >
            {t('pp.d.openExecution')}
          </Button>
        ) : (
          '—'
        )}
      </dd>
      {process.rootPid !== null ? (
        <>
          <dt>{t('pp.d.fRoot')}</dt>
          <dd>{t('pp.d.rootPid', { pid: process.rootPid })}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** Detail of one process: identity, resource use, related execution/project and its subtree. */
export function ProcessDetailDrawer({
  pid,
  narrow,
  pollMs,
  projectName,
  onClose,
  onSelectPid,
  onStop,
}: Props) {
  const { t } = useT();
  const detail = useQuery({
    queryKey: processKeys.detail(pid),
    queryFn: () => getProcess(pid),
    refetchInterval: pollMs,
    retry: (count, error) =>
      !(error instanceof ApiClientError && error.status === 404) && count < 2,
  });
  const process = detail.data;
  const blockReason = process ? stopBlockReason(process) : null;

  return (
    <Drawer
      open
      size={narrow ? '100%' : 520}
      title={
        process
          ? t('pp.d.titleOf', { pid: process.pid, name: processTitle(process) })
          : t('pp.d.title', { pid })
      }
      onClose={onClose}
      destroyOnHidden
      footer={
        process ? (
          <div className="dwp-pp-actions">
            {canStop(process) ? (
              <Button
                danger
                icon={<BorderOutlined aria-hidden="true" />}
                onClick={() => onStop(process)}
              >
                {t('pp.d.stopBtn', { pid: process.pid })}
              </Button>
            ) : null}
            <Button onClick={onClose}>{t('pp.d.close')}</Button>
          </div>
        ) : undefined
      }
    >
      {detail.isPending ? (
        <LoadingState label={t('pp.d.loading')} />
      ) : detail.isError ? (
        detail.error instanceof ApiClientError && detail.error.status === 404 ? (
          <ErrorState title={t('pp.d.gone', { pid })} description={t('pp.d.goneDesc')} />
        ) : (
          <ErrorState
            title={t('pp.d.loadError')}
            description={describeError(detail.error).description}
            onRetry={() => void detail.refetch()}
          />
        )
      ) : process ? (
        <div className="dwp-pp-drawer-body">
          <div className="dwp-pp-badges">
            <ProcessStatusBadge status={process.status} />
            {process.protected ? <ProtectedBadge /> : null}
          </div>
          <Typography.Text type="secondary">
            {processStatusDescription(process.status)}
          </Typography.Text>
          {blockReason ? (
            <Alert type="info" showIcon title={t('pp.d.cannotStop')} description={blockReason} />
          ) : null}
          {process.status === 'lost' && process.lostReason ? (
            <Alert
              type="warning"
              showIcon
              title={t('pp.d.lostReason')}
              description={process.lostReason}
            />
          ) : null}
          <div>
            <Typography.Text strong>{t('pp.d.command')}</Typography.Text>
            <pre
              className="dwp-exec-command"
              role="region"
              tabIndex={0}
              aria-label={t('pp.d.command')}
            >
              {commandLine(process)}
            </pre>
          </div>
          <Facts process={process} projectName={projectName} />
          <section aria-labelledby="process-tree-heading">
            <Typography.Title
              level={3}
              id="process-tree-heading"
              className="dwp-project-section-title"
            >
              {t('pp.d.tree', { n: process.tree.length })}
            </Typography.Title>
            <ul className="dwp-pp-tree" aria-label={t('pp.d.treeAria')}>
              {process.tree.map((node) => (
                <li
                  key={node.pid}
                  className={`dwp-pp-tree-item${node.pid === process.pid ? ' is-selected' : ''}`}
                  style={{ marginInlineStart: Math.max(0, node.depth - process.depth) * 16 }}
                >
                  {node.pid === process.pid ? (
                    <strong>
                      {node.pid} · {processTitle(node)} {t('pp.d.viewing')}
                    </strong>
                  ) : (
                    <Button
                      type="link"
                      className="dwp-pp-link"
                      onClick={() => onSelectPid(node.pid)}
                      aria-label={t('pp.d.viewOf', { pid: node.pid, name: processTitle(node) })}
                    >
                      {node.pid} · {processTitle(node)}
                    </Button>
                  )}
                  <ProcessStatusBadge status={node.status} />
                  {node.protected ? <ProtectedBadge /> : null}
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </Drawer>
  );
}
