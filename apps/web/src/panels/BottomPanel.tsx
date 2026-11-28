import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Button } from 'antd';
import { LoadingState, VisuallyHidden } from '../design-system';
import {
  advanceFollow,
  INITIAL_FOLLOW,
  nextTabIndex,
  PANEL_TABS,
  PANEL_TAB_LABELS,
  runningBadge,
  type FollowState,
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
const tabId = (key: PanelTabKey) => `dwp-panel-tab-${key}`;
const tabpanelId = (key: PanelTabKey) => `dwp-panel-tabpanel-${key}`;

type Props = {
  /** `docked`: the resizable section under the page. `drawer`: inside the mobile drawer. */
  variant: 'docked' | 'drawer';
  tab: PanelTabKey;
  onTabChange: (tab: PanelTabKey) => void;
  height: number;
  viewportHeight: number;
  onHeightChange: (height: number) => void;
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
  viewportHeight,
  onHeightChange,
  onClose,
  autoFollow,
  onAutoFollowChange,
  focusOnMount = false,
}: Props) {
  const executions = usePanelExecutions();
  const [follow, setFollow] = useState<FollowState>(INITIAL_FOLLOW);
  const tabRefs = useRef(new Map<PanelTabKey, HTMLButtonElement | null>());

  useEffect(() => {
    setFollow((current) => advanceFollow(current, executions.data, autoFollow));
  }, [executions.data, autoFollow]);

  useEffect(() => {
    if (focusOnMount) tabRefs.current.get(tab)?.focus();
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

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextTabIndex(index, PANEL_TABS.length, event.key);
    if (next === null) return;
    event.preventDefault();
    const key = PANEL_TABS[next] as PanelTabKey;
    onTabChange(key);
    tabRefs.current.get(key)?.focus();
  };

  const badge = runningBadge(executions.data);
  const tabLabel = (key: PanelTabKey): ReactNode =>
    key === 'executions' && badge ? (
      <>
        {PANEL_TAB_LABELS[key]}
        <span className="dwp-panel-badge" aria-hidden="true">
          {badge.text}
        </span>
        <VisuallyHidden>, {badge.spoken}</VisuallyHidden>
      </>
    ) : (
      PANEL_TAB_LABELS[key]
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

  const body = (
    <>
      <div className="dwp-panel-header">
        <div className="dwp-panel-tablist" role="tablist" aria-label="Công cụ">
          {PANEL_TABS.map((key, index) => {
            const selected = key === tab;
            return (
              <button
                key={key}
                ref={(element) => {
                  tabRefs.current.set(key, element);
                }}
                type="button"
                role="tab"
                id={tabId(key)}
                className="dwp-panel-tab"
                aria-selected={selected}
                {...(selected ? { 'aria-controls': tabpanelId(key) } : {})}
                tabIndex={selected ? 0 : -1}
                onClick={() => onTabChange(key)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                {tabLabel(key)}
              </button>
            );
          })}
        </div>
        {variant === 'docked' ? (
          <Button type="text" size="small" onClick={onClose} aria-label="Đóng bảng công cụ">
            Đóng
          </Button>
        ) : null}
      </div>
      <div
        className="dwp-panel-tabpanel"
        role="tabpanel"
        id={tabpanelId(tab)}
        aria-labelledby={tabId(tab)}
        data-tab={tab}
        tabIndex={0}
      >
        <Suspense fallback={<LoadingState label="Đang tải nội dung tab" />}>{content}</Suspense>
      </div>
    </>
  );

  if (variant === 'drawer') return <div className="dwp-panel-body">{body}</div>;

  return (
    <section
      id={PANEL_ID}
      className="dwp-bottom-panel"
      aria-label="Bảng công cụ dưới"
      style={{ height }}
    >
      <PanelResizeHandle
        height={height}
        viewportHeight={viewportHeight}
        onChange={onHeightChange}
        controls={PANEL_ID}
      />
      <div className="dwp-panel-body">{body}</div>
    </section>
  );
}
