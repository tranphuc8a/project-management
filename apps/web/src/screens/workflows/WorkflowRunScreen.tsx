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
  if (output.isPending) return <LoadingState label={`Đang tải output node ${nodeId}`} />;
  if (output.isError) {
    return (
      <InlineError
        title="Không tải được output"
        description={output.error.message}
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
        aria-label={`Output node ${nodeId}`}
      >
        {output.data.output || '(trống)'}
      </pre>
    </div>
  );
}

function NodeItem({ row, runId }: { row: NodeRow; runId: string }) {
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
          <Tag>{row.type === 'action' ? 'Action' : 'Script'}</Tag>
          <StateBadge display={display} />
        </div>
        <div className="dwp-exec-row-meta">
          <span>Điều kiện: {row.condition}</span>
          <span>
            Chạy sau:{' '}
            {row.dependsOn.length > 0 ? row.dependsOn.join(', ') : 'không phụ thuộc node nào'}
          </span>
        </div>
        {node ? (
          <div className="dwp-exec-row-meta">
            <span>{node.attempts} lần thử</span>
            <span>exit {node.exitCode ?? '—'}</span>
            <span>
              {node.startedAt !== null && node.endedAt !== null
                ? formatDuration(node.endedAt - node.startedAt)
                : node.startedAt !== null
                  ? 'đang chạy'
                  : '—'}
            </span>
          </div>
        ) : null}
        {node?.state === 'skipped' ? (
          <Typography.Text className="dwp-wf-reason">
            Bỏ qua: {translateNodeReason(node.reason)}
          </Typography.Text>
        ) : null}
        {node?.error ? (
          <Typography.Text className="dwp-wf-reason dwp-wf-error">
            <CloseCircleFilled aria-hidden="true" /> Lỗi: {translateNodeError(node.error)}
          </Typography.Text>
        ) : null}
        {node ? (
          <div className="dwp-wf-node-actions">
            <Button
              aria-expanded={open}
              aria-controls={open ? outputId : undefined}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? 'Ẩn output' : 'Xem output'}
              <span className="dwp-visually-hidden"> của node {row.id}</span>
            </Button>
            {node.executionId ? (
              <Button
                type="link"
                className="dwp-exec-link"
                onClick={() => navigateTo(executionPath(node.executionId as string))}
              >
                Xem execution
                <span className="dwp-visually-hidden"> của node {row.id}</span>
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
      Quay lại Workflows
    </Button>
  );

  if (detail.isPending) return <LoadingState label="Đang tải run workflow" />;
  if (detail.isError) {
    const missing = detail.error instanceof ApiClientError && detail.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState title="Không tìm thấy run" description="Run không tồn tại trong lịch sử." />
        ) : (
          <ErrorState
            title="Không tải được run"
            description={detail.error.message}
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
        <Button onClick={() => navigateTo(workflowPath(run.workflowId))}>Mở workflow</Button>
        {active ? (
          <Popconfirm
            title="Hủy run này?"
            description={
              <span className="dwp-ws-confirm">
                Dừng cả cây tiến trình của mọi node đang chạy; node chưa chạy được đánh dấu “bỏ qua”
                (run cancelled). Không thể hoàn tác và không thử lại.
              </span>
            }
            okText="Hủy run"
            cancelText="Không hủy"
            okButtonProps={{ danger: true }}
            onConfirm={() => cancel.mutate()}
          >
            <Button danger icon={<BorderOutlined aria-hidden="true" />} loading={cancel.isPending}>
              Hủy run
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
            {`Run ${display.label.toLowerCase()}`}
          </span>
        </div>
        <div className="dwp-exec-row-meta">
          <span>Kích hoạt: {triggerLabel(run.trigger)}</span>
          <span>Xếp hàng {formatTimestamp(run.queuedAt)}</span>
          <span>Bắt đầu {formatTimestamp(run.startedAt)}</span>
          <span>Kết thúc {formatTimestamp(run.endedAt)}</span>
          <span>Thời lượng {duration}</span>
          <code>{run.id}</code>
        </div>
        {run.error ? (
          <Typography.Text className="dwp-wf-error">
            <CloseCircleFilled aria-hidden="true" /> Lỗi: {translateNodeError(run.error)}
          </Typography.Text>
        ) : null}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="nodes-heading">
        <Typography.Title level={2} id="nodes-heading" className="dwp-exec-heading">
          Node ({rows.length})
        </Typography.Title>
        {rows.length === 0 ? (
          <EmptyState compact title="Run không có node" />
        ) : (
          <ul className="dwp-exec-list" aria-label="Trạng thái từng node">
            {rows.map((row) => (
              <NodeItem key={row.id} row={row} runId={runId} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
