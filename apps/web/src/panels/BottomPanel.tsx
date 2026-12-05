import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Button, Tooltip } from 'antd';
import { DownOutlined, FullscreenExitOutlined, FullscreenOutlined } from '@ant-design/icons';
import { useT } from '../i18n';
import { LoadingState, TabStrip, VisuallyHidden, type TabDef } from '../design-system';
import {
  advanceFollow,
  INITIAL_FOLLOW,
  PANEL_TABS,
  PANEL_TAB_LABELS,
  runningBadge,
  type FollowState,
  type PanelBounds,
  type PanelTabKey,
} from './panel-model';
import { PanelResizeHandle } from './PanelResizeHandle';
import { usePanelExecutions } from './usePanelExecutions';
import './panels.css';

// Only the visible tab is loaded and mounted: a closed panel or a hidden tab costs no requests
// and no timers.
const TerminalsTab = lazy(() =>
  import('./TerminalsTab').then((module) => ({ default: module.TerminalsTab })),
);
const OutputTab = lazy(() =>
  import('./OutputTab').then((module) => ({ default: module.OutputTab })),
);
const ExecutionsTab = lazy(() =>
  import('./ExecutionsTab').then((module) => ({ default: module.ExecutionsTab })),
);
const TasksTab = lazy(() => import('./TasksTab').then((module) => ({ default: module.TasksTab })));

export const PANEL_ID = 'dwp-bottom-panel';
const tabpanelId = (key: string) => `dwp-panel-tabpanel-${key}`;

type Props = {
  /** `docked`: the resizable section under the page. `drawer`: inside the mobile drawer. */
  variant: 'docked' | 'drawer';
  tab: PanelTabKey;
  onTabChange: (tab: PanelTabKey) => void;
  /** Docked height in px (already clamped to `bounds`); unused by the drawer. */
  height?: number;
  bounds?: PanelBounds;
  onHeightChange?: (height: number) => void;
  /** Double click on the resize handle: back to the default size. */
  onResetSize?: () => void;
  /** The panel fills the whole column (the shell hides the page); docked only. */
  maximized?: boolean;
  onToggleMaximized?: () => void;
  /**
   * Hides the panel with CSS but keeps it mounted, so tab state and anything inside (sessions,
   * polling position) survives. For modes that take the whole window (Focus/Fullscreen).
   */
  hidden?: boolean;
  /** "Hide" (the panel closes; the drawer closes too). */
  onClose: () => void;
  autoFollow: boolean;
  onAutoFollowChange: (value: boolean) => void;
  /** Move focus to the active tab once mounted (opened from the keyboard). */
  focusOnMount?: boolean;
};

export function BottomPanel({
  variant,
  tab,
  onTabChange,
  height,
  bounds,
  onHeightChange,
  onResetSize,
  maximized = false,
  onToggleMaximized,
  hidden = false,
  onClose,
  autoFollow,
  onAutoFollowChange,
  focusOnMount = false,
}: Props) {
  const { t, locale } = useT();
  const executions = usePanelExecutions();
  const [follow, setFollow] = useState<FollowState>(INITIAL_FOLLOW);
  const headerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFollow((current) => advanceFollow(current, executions.data, autoFollow));
  }, [executions.data, autoFollow]);

  useEffect(() => {
    if (focusOnMount) {
      headerRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
    // Only the opening matters; later tab changes keep the focus where the user put it.
  }, []);

  const select = useCallback(
    (executionId: string) => setFollow((current) => ({ ...current, followId: executionId })),
    [],
  );
  const showOutput = useCallback(
    (executionId: string) => {
      select(executionId);
      onTabChange('output');
    },
    [select, onTabChange],
  );

  const badge = runningBadge(executions.data);
  const tabs = useMemo<TabDef[]>(
    () =>
      PANEL_TABS.map((key) => ({
        key,
        label: PANEL_TAB_LABELS[key],
        ...(key === 'executions' && badge
          ? {
              badge: (
                <>
                  <span aria-hidden="true">{badge.text}</span>
                  <VisuallyHidden>, {badge.spoken}</VisuallyHidden>
                </>
              ),
            }
          : {}),
      })),
    [badge?.text, badge?.spoken, locale],
  );

  let content: ReactNode;
  if (tab === 'terminals') content = <TerminalsTab />;
  else if (tab === 'output') {
    content = (
      <OutputTab
        executions={executions}
        followId={follow.followId}
        onSelect={select}
        autoFollow={autoFollow}
        onAutoFollowChange={onAutoFollowChange}
      />
    );
  } else if (tab === 'executions') {
    content = <ExecutionsTab executions={executions} onShowOutput={showOutput} />;
  } else content = <TasksTab />;

  // Double click on the empty part of the header toggles maximize (a double click on a tab or a
  // button belongs to that control).
  const onHeaderDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!onToggleMaximized) return;
    if ((event.target as HTMLElement).closest('button, [role="tab"]')) return;
    onToggleMaximized();
  };

  const docked = variant === 'docked';
  const maximizeLabel = maximized ? t('panel.restore') : t('panel.maximize');
  const body = (
    <>
      <div ref={headerRef} className="dwp-panel-header" onDoubleClick={onHeaderDoubleClick}>
        <TabStrip
          className="dwp-panel-tabs"
          tabs={tabs}
          active={tab}
          onChange={(key) => onTabChange(key as PanelTabKey)}
          label={t('panel.tabs')}
          idPrefix="dwp-panel-tab"
          panelId={tabpanelId}
        />
        {docked ? (
          <div className="dwp-panel-header-actions">
            {onToggleMaximized ? (
              <Tooltip title={t('panel.maximizeTip', { label: maximizeLabel })}>
                <Button
                  type="text"
                  size="small"
                  aria-label={maximizeLabel}
                  icon={maximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                  onClick={onToggleMaximized}
                />
              </Tooltip>
            ) : null}
            <Tooltip title={t('panel.hideTip')}>
              <Button
                type="text"
                size="small"
                aria-label={t('panel.close')}
                icon={<DownOutlined />}
                onClick={onClose}
              />
            </Tooltip>
          </div>
        ) : null}
      </div>
      <div
        className="dwp-panel-tabpanel"
        role="tabpanel"
        id={tabpanelId(tab)}
        aria-labelledby={`dwp-panel-tab-${tab}`}
        data-tab={tab}
        tabIndex={0}
      >
        <Suspense fallback={<LoadingState label={t('panel.loadingTab')} />}>{content}</Suspense>
      </div>
    </>
  );

  if (!docked) {
    return (
      <div className="dwp-panel-body dwp-panel-drawer">
        <span className="dwp-panel-grabber" aria-hidden="true" />
        {body}
      </div>
    );
  }

  return (
    <section
      id={PANEL_ID}
      className="dwp-bottom-panel"
      aria-label={t('panel.region')}
      data-state={maximized ? 'maximized' : 'docked'}
      hidden={hidden}
      style={maximized || height === undefined ? undefined : { height }}
    >
      {!maximized && bounds && height !== undefined && onHeightChange ? (
        <PanelResizeHandle
          height={height}
          bounds={bounds}
          onChange={onHeightChange}
          onReset={onResetSize ?? (() => undefined)}
          controls={PANEL_ID}
        />
      ) : null}
      <div className="dwp-panel-body">{body}</div>
    </section>
  );
}
