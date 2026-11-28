import { lazy, Suspense } from 'react';
import { Alert, Button, Typography } from 'antd';
import type { TerminalSessionDto } from '@dwp/contracts';
import { EmptyState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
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
  const { t } = useT();
  return (
    <div
      className="dwp-term-lost"
      role="region"
      aria-label={t('terminals.grid.lostRegion', { name: session.name })}
    >
      <Alert
        type="warning"
        showIcon
        role="alert"
        title={t('terminals.grid.lostTitle')}
        description={
          <div className="dwp-term-alert-body">
            <span>
              {t('terminals.grid.lostBody', { name: session.name })}{' '}
              <Typography.Text code>{session.cwd}</Typography.Text>
            </span>
            <div className="dwp-term-lost-actions">
              <Button type="primary" size="small" onClick={onReopen}>
                {t('terminals.grid.reopen')}
              </Button>
              <Button size="small" onClick={onDismiss}>
                {t('terminals.grid.dismissLost')}
              </Button>
            </div>
          </div>
        }
      />
    </div>
  );
}

/**
 * The panes of the current split; the grid fills the height the screen gives it. A narrow screen
 * shows only the focused pane. With more than one pane each gets a one-line head (number, name,
 * which one is selected); a single pane has none, its footer already names project and folder.
 */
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
  const { t } = useT();
  const panes = visiblePanes(layout, narrow);
  const multi = layout.panes.length > 1 && !narrow;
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
            aria-label={
              layout.panes.length > 1
                ? t('terminals.grid.paneN', { n: index + 1 })
                : t('terminals.grid.pane')
            }
            onMouseDownCapture={() => onFocusPane(index)}
          >
            {session && multi ? (
              <div className="dwp-term-pane-head">
                <span className="dwp-term-pane-index">
                  {t('terminals.grid.paneN', { n: index + 1 })}
                </span>
                <Typography.Text strong ellipsis>
                  {session.name}
                </Typography.Text>
                {focused ? (
                  <span className="dwp-term-pane-badge">{t('terminals.grid.selected')}</span>
                ) : null}
              </div>
            ) : null}
            {!session ? (
              <EmptyState
                compact
                title={t('terminals.grid.emptyTitle')}
                description={t('terminals.grid.emptyDescription')}
                action={
                  <Button size="small" onClick={onOpenNew}>
                    {t('terminals.bar.new')}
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
              <Suspense fallback={<LoadingState label={t('terminals.grid.loading')} />}>
                <TerminalPane
                  key={session.id}
                  sessionId={session.id}
                  title={session.name}
                  settings={settings}
                  focused={focused}
                  showFocusRing={focused && multi}
                  autoFocus={freshId === session.id}
                  onFocusPane={() => onFocusPane(index)}
                  onSwitchPane={onSwitchPane}
                  onDownloadLog={(raw) => onDownloadLog(session.id, raw)}
                  meta={
                    <span className="dwp-term-meta" title={session.cwd}>
                      {project ? <span className="dwp-term-meta-project">{project}</span> : null}
                      <span className="dwp-term-meta-cwd">{session.cwd}</span>
                    </span>
                  }
                  exitedActions={
                    <div className="dwp-term-lost-actions">
                      <Button size="small" type="primary" onClick={() => onReopen(session)}>
                        {t('terminals.grid.reopen')}
                      </Button>
                      <DeleteOutputConfirm onConfirm={() => onDismiss(session)}>
                        <Button size="small">{t('terminals.close.deleteOutputOk')}</Button>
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
