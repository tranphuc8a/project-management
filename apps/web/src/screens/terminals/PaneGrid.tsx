import { lazy, Suspense } from 'react';
import { Alert, Button, Typography } from 'antd';
import type { TerminalSessionDto } from '@dwp/contracts';
import { EmptyState, LoadingState } from '../../design-system';
import type { TerminalPaneSettings } from '../../design-system/TerminalPane';
import { DeleteOutputConfirm } from './SessionTabs';
import { visiblePanes, type TerminalLayout } from './terminal-model';

// xterm lives in this lazily loaded chunk; the screen shell above stays light.
const TerminalPane = lazy(() => import('../../design-system/TerminalPane'));

type Props = {
  layout: TerminalLayout;
  sessions: ReadonlyMap<string, TerminalSessionDto>;
  projectNames: ReadonlyMap<string, string>;
  settings: TerminalPaneSettings;
  narrow: boolean;
  /** Session opened a moment ago: focus its terminal once ready. */
  freshId: string | null;
  onFocusPane: (index: number) => void;
  onSwitchPane: (delta: 1 | -1) => void;
  onOpenNew: () => void;
  onReopen: (session: TerminalSessionDto) => void;
  onDismiss: (session: TerminalSessionDto) => void;
  onDownloadLog: (id: string, raw: boolean) => Promise<void>;
};

function LostSession({
  session,
  onReopen,
  onDismiss,
}: {
  session: TerminalSessionDto;
  onReopen: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="dwp-term-lost" role="region" aria-label={`Terminal ${session.name} đã mất`}>
      <Alert
        type="warning"
        showIcon
        role="alert"
        title="Phiên không khôi phục được sau khi backend khởi động lại"
        description={
          <div className="dwp-term-alert-body">
            <span>
              Shell và mọi tiến trình trong &quot;{session.name}&quot; đã dừng cùng backend cũ nên
              không thể nối lại hay xem output. Thư mục làm việc trước đó:{' '}
              <Typography.Text code>{session.cwd}</Typography.Text>
            </span>
            <div className="dwp-term-lost-actions">
              <Button type="primary" size="small" onClick={onReopen}>
                Mở phiên mới cùng cấu hình
              </Button>
              <Button size="small" onClick={onDismiss}>
                Xóa phiên này khỏi danh sách
              </Button>
            </div>
          </div>
        }
      />
    </div>
  );
}

/** The panes of the current split. A narrow screen shows only the focused pane. */
export function PaneGrid({
  layout,
  sessions,
  projectNames,
  settings,
  narrow,
  freshId,
  onFocusPane,
  onSwitchPane,
  onOpenNew,
  onReopen,
  onDismiss,
  onDownloadLog,
}: Props) {
  const panes = visiblePanes(layout, narrow);
  const multi = layout.panes.length > 1;
  const gridClass = `dwp-term-grid is-${narrow ? 'single' : layout.split}`;

  return (
    <div className={gridClass}>
      {panes.map(({ index, id }) => {
        const session = id ? (sessions.get(id) ?? null) : null;
        const focused = index === layout.focused;
        const project = session?.projectId ? projectNames.get(session.projectId) : undefined;
        return (
          <div
            key={index}
            className={focused && multi ? 'dwp-term-pane-frame is-focused' : 'dwp-term-pane-frame'}
            role="group"
            aria-label={multi ? `Pane ${index + 1}` : 'Pane terminal'}
            onMouseDownCapture={() => onFocusPane(index)}
          >
            {session ? (
              <div className="dwp-term-pane-head">
                {multi ? <span className="dwp-term-pane-index">Pane {index + 1}</span> : null}
                <Typography.Text strong ellipsis>
                  {session.name}
                </Typography.Text>
                {project ? <Typography.Text type="secondary">{project}</Typography.Text> : null}
                <Typography.Text
                  type="secondary"
                  ellipsis
                  className="dwp-term-code"
                  title={session.cwd}
                >
                  {session.cwd}
                </Typography.Text>
                {focused && multi ? <span className="dwp-term-pane-badge">Đang chọn</span> : null}
              </div>
            ) : null}
            {!session ? (
              <EmptyState
                compact
                title="Pane trống"
                description="Chọn một tab ở trên để hiển thị ở đây, hoặc mở terminal mới."
                action={
                  <Button size="small" onClick={onOpenNew}>
                    Mở terminal mới
                  </Button>
                }
              />
            ) : session.state === 'lost' ? (
              <LostSession
                session={session}
                onReopen={() => onReopen(session)}
                onDismiss={() => onDismiss(session)}
              />
            ) : (
              <Suspense fallback={<LoadingState label="Đang tải terminal" />}>
                <TerminalPane
                  key={session.id}
                  sessionId={session.id}
                  title={session.name}
                  settings={settings}
                  focused={focused}
                  autoFocus={freshId === session.id}
                  onFocusPane={() => onFocusPane(index)}
                  onSwitchPane={onSwitchPane}
                  onDownloadLog={(raw) => onDownloadLog(session.id, raw)}
                  exitedActions={
                    <div className="dwp-term-lost-actions">
                      <Button size="small" type="primary" onClick={() => onReopen(session)}>
                        Mở phiên mới cùng cấu hình
                      </Button>
                      <DeleteOutputConfirm onConfirm={() => onDismiss(session)}>
                        <Button size="small">Xóa phiên</Button>
                      </DeleteOutputConfirm>
                    </div>
                  }
                />
              </Suspense>
            )}
          </div>
        );
      })}
    </div>
  );
}
