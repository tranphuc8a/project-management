import { BorderOutlined } from '@ant-design/icons';
import { Alert, Button, Drawer, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ProcessDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { getProcess, processKeys } from '../../api/processes';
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
  return (
    <dl className="dwp-pp-facts">
      <dt>PID</dt>
      <dd>{process.pid}</dd>
      <dt>PPID</dt>
      <dd>{process.ppid ?? '—'}</dd>
      <dt>Người dùng</dt>
      <dd>{process.user ?? '—'}</dd>
      <dt>Bắt đầu</dt>
      <dd>{formatTimestamp(process.startedAt)}</dd>
      <dt>Trạng thái kernel</dt>
      <dd>{process.kernelState ?? '—'}</dd>
      <dt>Thời gian CPU</dt>
      <dd>{process.cpuTimeMs === null ? '—' : formatDuration(process.cpuTimeMs)}</dd>
      <dt>Bộ nhớ (RSS)</dt>
      <dd>{formatBytes(process.rssBytes)}</dd>
      <dt>Luồng</dt>
      <dd>{process.threads ?? '—'}</dd>
      <dt>Project</dt>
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
      <dt>Execution</dt>
      <dd>
        {process.executionId ? (
          <Button
            type="link"
            className="dwp-pp-link"
            onClick={() =>
              navigateTo(`/executions/${encodeURIComponent(process.executionId as string)}`)
            }
          >
            Mở execution
          </Button>
        ) : (
          '—'
        )}
      </dd>
      {process.rootPid !== null ? (
        <>
          <dt>Gốc được quản lý</dt>
          <dd>pid {process.rootPid}</dd>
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
      title={process ? `Process ${process.pid} · ${processTitle(process)}` : `Process ${pid}`}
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
                Dừng process {process.pid}
              </Button>
            ) : null}
            <Button onClick={onClose}>Đóng</Button>
          </div>
        ) : undefined
      }
    >
      {detail.isPending ? (
        <LoadingState label="Đang tải chi tiết process" />
      ) : detail.isError ? (
        detail.error instanceof ApiClientError && detail.error.status === 404 ? (
          <ErrorState
            title={`Process ${pid} đã thoát`}
            description="Không còn process nào với pid này. Đóng và làm mới danh sách."
          />
        ) : (
          <ErrorState
            title="Không tải được chi tiết process"
            description={detail.error.message}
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
            <Alert
              type="info"
              showIcon
              title="Không thể dừng process này"
              description={blockReason}
            />
          ) : null}
          {process.status === 'lost' && process.lostReason ? (
            <Alert type="warning" showIcon title="Lý do mất dấu" description={process.lostReason} />
          ) : null}
          <div>
            <Typography.Text strong>Lệnh</Typography.Text>
            <pre className="dwp-exec-command">{commandLine(process)}</pre>
          </div>
          <Facts process={process} projectName={projectName} />
          <section aria-labelledby="process-tree-heading">
            <Typography.Title
              level={3}
              id="process-tree-heading"
              className="dwp-project-section-title"
            >
              Cây process ({process.tree.length})
            </Typography.Title>
            <ul className="dwp-pp-tree" aria-label="Cây process">
              {process.tree.map((node) => (
                <li
                  key={node.pid}
                  className={`dwp-pp-tree-item${node.pid === process.pid ? ' is-selected' : ''}`}
                  style={{ marginInlineStart: Math.max(0, node.depth - process.depth) * 16 }}
                >
                  {node.pid === process.pid ? (
                    <strong>
                      {node.pid} · {processTitle(node)} (đang xem)
                    </strong>
                  ) : (
                    <Button
                      type="link"
                      className="dwp-pp-link"
                      onClick={() => onSelectPid(node.pid)}
                      aria-label={`Xem process ${node.pid} ${processTitle(node)}`}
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
