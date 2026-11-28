import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Typography } from 'antd';
import { useRealtimeStatus, useRealtimeTopic } from '../api/useRealtime';
import { EmptyState, InlineError, LoadingState, StatusTag } from '../design-system';
import { LinkButton } from './LinkButton';
import {
  isTerminalsUnavailable,
  listTerminalSessions,
  panelTerminalKeys,
  terminalStateLabel,
  terminalStatusKey,
} from './terminals-probe';
import './panels.css';

const POLL_CONNECTED_MS = 30_000;
const POLL_DISCONNECTED_MS = 5_000;

/**
 * Terminal sessions, feature-detected: a backend without `GET /terminals` shows "not ready"
 * (never a red error) and is not polled again. The interactive terminal (xterm) lives on the
 * Terminals screen; this tab lists sessions and opens that screen.
 */
export function TerminalsTab() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const query = useQuery({
    queryKey: panelTerminalKeys.list,
    queryFn: listTerminalSessions,
    retry: false,
    refetchInterval: (current) =>
      current.state.error && isTerminalsUnavailable(current.state.error)
        ? false
        : connected
          ? POLL_CONNECTED_MS
          : POLL_DISCONNECTED_MS,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: panelTerminalKeys.list });
  useRealtimeTopic('terminals', { onEvent: refresh, onResync: refresh });

  if (query.isPending) return <LoadingState label="Đang kiểm tra terminal" />;

  if (query.isError) {
    if (isTerminalsUnavailable(query.error)) {
      return (
        <EmptyState
          compact
          title="Terminal chưa sẵn sàng"
          description="Máy chủ hiện chưa cung cấp terminal. Khi tính năng được bật, các phiên terminal sẽ hiện ở đây."
        />
      );
    }
    return (
      <InlineError
        title="Không tải được danh sách terminal"
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const sessions = query.data;
  if (sessions.length === 0) {
    return (
      <EmptyState
        compact
        title="Chưa có phiên terminal nào"
        description="Mở trang Terminals để tạo một phiên shell."
        action={<LinkButton to="/terminals">Mở Terminals</LinkButton>}
      />
    );
  }
  const running = sessions.filter((session) => session.state === 'running').length;
  return (
    <div className="dwp-panel-scroll">
      <div className="dwp-panel-toolbar">
        <Typography.Text type="secondary" role="status">
          {running} đang chạy · {sessions.length} phiên
        </Typography.Text>
        <span className="dwp-panel-spacer" />
        <LinkButton to="/terminals" size="small">
          Mở Terminals
        </LinkButton>
      </div>
      <ul className="dwp-panel-list" aria-label="Phiên terminal">
        {sessions.map((session) => (
          <li key={session.id} className="dwp-panel-row">
            <div className="dwp-panel-row-main">
              <StatusTag
                kind="process"
                state={terminalStatusKey(session.state)}
                label={terminalStateLabel(session.state)}
              />
              <Typography.Text strong>{session.name}</Typography.Text>
              <Typography.Text type="secondary" className="dwp-panel-path" title={session.cwd}>
                {session.cwd}
              </Typography.Text>
              {session.exitCode !== null && session.state === 'exited' ? (
                <span className="dwp-panel-meta">exit {session.exitCode}</span>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
