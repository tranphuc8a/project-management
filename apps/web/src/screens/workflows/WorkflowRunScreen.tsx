import { useEffect, useRef, useState } from 'react';
import { ArrowLeftOutlined, BorderOutlined, CloseCircleFilled } from '@ant-design/icons';
import { Button, Popconfirm, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { workflowRunTopic } from '@dwp/contracts';
import type { WorkflowRunDetailDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import {
  cancelWorkflowRun,
  getWorkflowNodeOutput,
  getWorkflowRun,
  workflowKeys,
} from '../../api/workflows';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { serverContentText, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { formatDuration, formatTimestamp } from '../executions/execution-state';
import { executionPath } from '../executions/ExecutionRow';
import { StateBadge } from '../workspaces/StateBadge';
import {
  applyNodeEvent,
  applyRunEvent,
  describeWorkflowError,
  isNodeActive,
  isRunActive,
  nodeRows,
  nodeStateDisplay,
  nodeStateFromEvent,
  outputNote,
  runStateDisplay,
  runStateFromEvent,
  runDurationMs,
  translateNodeError,
  translateNodeReason,
  triggerLabel,
  workflowPath,
  type NodeRow,
} from './workflow-model';
import '../executions/executions.css';
import '../projects/projects.css';
import './workflows.css';

function NodeOutput({ runId, nodeId, active }: { runId: string; nodeId: string; active: boolean }) {
  const { t } = useT();
  const connected = useRealtimeStatus() === 'connected';
  const output = useQuery({
    queryKey: workflowKeys.nodeOutput(runId, nodeId),
    queryFn: () => getWorkflowNodeOutput(runId, nodeId),
    refetchInterval: active ? (connected ? 3000 : 1000) : false,
  });
  const { refetch } = output;
  // The node just ended: fetch the final output once more.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) void refetch();
    wasActive.current = active;
  }, [active, refetch]);
  if (output.isPending) return <LoadingState label={t('wf.run.outputLoading', { id: nodeId })} />;
  if (output.isError) {
    return (
      <InlineError
        title={t('wf.run.outputError')}
        description={describeWorkflowError(output.error).description}
        onRetry={() => void output.refetch()}
      />
    );
  }
  return (
    <div className="dwp-wf-output">
      <Typography.Text type="secondary">{outputNote(output.data.output)}</Typography.Text>
      <pre
        className="dwp-output-log dwp-wf-output-log"
        role="region"
        tabIndex={0}
        aria-label={t('wf.run.outputAria', { id: nodeId })}
      >
        {output.data.output || t('wf.run.outputEmpty')}
      </pre>
    </div>
  );
}

function NodeItem({ row, runId }: { row: NodeRow; runId: string }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const node = row.run;
  const display = nodeStateDisplay(node?.state ?? 'pending');
  const outputId = `output-${row.id}`;
  return (
    <li className="dwp-exec-row dwp-wf-node" data-node-id={row.id}>
      <div className="dwp-exec-row-main">
        <div className="dwp-project-title-row">
          <strong>{row.name}</strong>
          {row.name !== row.id ? <code>{row.id}</code> : null}
          <Tag>{row.type === 'action' ? t('wf.run.typeAction') : t('wf.run.typeScript')}</Tag>
          <StateBadge display={display} />
        </div>
        <div className="dwp-exec-row-meta">
          <span>{t('wf.run.condition', { value: row.condition })}</span>
          <span>
            {t('wf.run.after', {
              value: row.dependsOn.length > 0 ? row.dependsOn.join(', ') : t('wf.run.afterNone'),
            })}
          </span>
        </div>
        {node ? (
          <div className="dwp-exec-row-meta">
            <span>{t('wf.run.attempts', { n: node.attempts })}</span>
            <span>{t('wf.run.exit', { code: node.exitCode ?? '—' })}</span>
            <span>
              {node.startedAt !== null && node.endedAt !== null
                ? formatDuration(node.endedAt - node.startedAt)
                : node.startedAt !== null
                  ? t('wf.run.nodeRunning')
                  : '—'}
            </span>
          </div>
        ) : null}
        {node?.state === 'skipped' ? (
          <Typography.Text className="dwp-wf-reason">
            {t('wf.run.skipped', { reason: translateNodeReason(node) })}
          </Typography.Text>
        ) : null}
        {node?.error ? (
          <Typography.Text className="dwp-wf-reason dwp-wf-error">
            <CloseCircleFilled aria-hidden="true" />{' '}
            {t('wf.run.error', { error: translateNodeError(node) })}
          </Typography.Text>
        ) : null}
        {node ? (
          <div className="dwp-wf-node-actions">
            <Button
              aria-expanded={open}
              aria-controls={open ? outputId : undefined}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? t('wf.run.hideOutput') : t('wf.run.showOutput')}
              <span className="dwp-visually-hidden">{t('wf.run.ofNode', { id: row.id })}</span>
            </Button>
            {node.executionId ? (
              <Button
                type="link"
                className="dwp-exec-link"
                onClick={() => navigateTo(executionPath(node.executionId as string))}
              >
                {t('wf.run.viewExecution')}
                <span className="dwp-visually-hidden">{t('wf.run.ofNode', { id: row.id })}</span>
              </Button>
            ) : null}
          </div>
        ) : null}
        {open && node ? (
          <div id={outputId}>
            <NodeOutput runId={runId} nodeId={row.id} active={isNodeActive(node.state)} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function WorkflowRunScreen({ runId }: { runId: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const key = workflowKeys.run(runId);

  const detail = useQuery({
    queryKey: key,
    queryFn: () => getWorkflowRun(runId),
    refetchInterval: (query) =>
      isRunActive(query.state.data?.state) && !query.state.error
        ? connected
          ? 5000
          : 1000
        : false,
  });

  useRealtimeTopic(workflowRunTopic(runId), {
    onEvent: (event) => {
      const run = runStateFromEvent(event);
      if (run) {
        queryClient.setQueryData<WorkflowRunDetailDto>(key, (old) =>
          old ? applyRunEvent(old, run) : old,
        );
        // A finished run stops polling: take the final node states from the server, because a node
        // event can be missed while the subscription starts (the run ends within a second).
        if (!isRunActive(run.state)) void queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      const node = nodeStateFromEvent(event);
      if (node) {
        queryClient.setQueryData<WorkflowRunDetailDto>(key, (old) =>
          old ? applyNodeEvent(old, node) : old,
        );
      }
    },
    onResync: () => void queryClient.invalidateQueries({ queryKey: key }),
  });

  const cancel = useMutation({
    mutationFn: () => cancelWorkflowRun(runId),
    onSuccess: (updated) => {
      queryClient.setQueryData(key, updated);
      void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists });
    },
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/workflows')}
    >
      {t('wf.run.back')}
    </Button>
  );

  if (detail.isPending) return <LoadingState label={t('wf.run.loading')} />;
  if (detail.isError) {
    const missing = detail.error instanceof ApiClientError && detail.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState title={t('wf.run.notFound')} description={t('wf.run.notFoundHint')} />
        ) : (
          <ErrorState
            title={t('wf.run.loadError')}
            description={describeWorkflowError(detail.error).description}
            onRetry={() => void detail.refetch()}
          />
        )}
      </div>
    );
  }

  const run = detail.data;
  const active = isRunActive(run.state);
  const rows = nodeRows(run);
  const display = runStateDisplay(run.state);
  const failure = cancel.isError ? describeWorkflowError(cancel.error) : null;
  const duration = formatDuration(runDurationMs(run));

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        <Button onClick={() => navigateTo(workflowPath(run.workflowId))}>{t('wf.run.open')}</Button>
        {active ? (
          <Popconfirm
            title={t('wf.run.cancelTitle')}
            description={<span className="dwp-ws-confirm">{t('wf.run.cancelDesc')}</span>}
            okText={t('wf.run.cancelOk')}
            cancelText={t('wf.run.cancelNo')}
            okButtonProps={{ danger: true }}
            onConfirm={() => cancel.mutate()}
          >
            <Button danger icon={<BorderOutlined aria-hidden="true" />} loading={cancel.isPending}>
              {t('wf.run.cancel')}
            </Button>
          </Popconfirm>
        ) : null}
      </div>
      {failure ? <InlineError title={failure.title} description={failure.description} /> : null}

      <section className="dwp-exec-panel" aria-labelledby="run-title">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="run-title" className="dwp-exec-heading">
            {run.workflowName}
          </Typography.Title>
          <StateBadge display={display} />
          <span className="dwp-visually-hidden" role="status">
            {t('wf.run.announce', { state: display.label.toLowerCase() })}
          </span>
        </div>
        <div className="dwp-exec-row-meta">
          <span>{t('wf.run.trigger', { value: triggerLabel(run.trigger) })}</span>
          <span>{t('wf.run.queued', { when: formatTimestamp(run.queuedAt) })}</span>
          <span>{t('wf.run.started', { when: formatTimestamp(run.startedAt) })}</span>
          <span>{t('wf.run.ended', { when: formatTimestamp(run.endedAt) })}</span>
          <span>{t('wf.run.duration', { value: duration })}</span>
          <code>{run.id}</code>
        </div>
        {run.error ? (
          <Typography.Text className="dwp-wf-error">
            <CloseCircleFilled aria-hidden="true" />{' '}
            {t('wf.run.error', { error: serverContentText(run.error) })}
          </Typography.Text>
        ) : null}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="nodes-heading">
        <Typography.Title level={2} id="nodes-heading" className="dwp-exec-heading">
          {t('wf.run.nodes', { n: rows.length })}
        </Typography.Title>
        {rows.length === 0 ? (
          <EmptyState compact title={t('wf.run.noNodes')} />
        ) : (
          <ul className="dwp-exec-list" aria-label={t('wf.run.nodesAria')}>
            {rows.map((row) => (
              <NodeItem key={row.id} row={row} runId={runId} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
