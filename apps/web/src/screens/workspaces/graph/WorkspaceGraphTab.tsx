import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  WorkspaceDependencyDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceRunDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { EmptyState, ErrorState, LoadingState, useContainerSize } from '../../../design-system';
import { useT } from '../../../i18n';
import { GraphLegend } from './GraphLegend';
import { NodeDetailPanel } from './NodeDetailPanel';
import { RunBar } from './RunBar';
import { buildGraphModel } from './graph-model';
import { TransitionAnnouncer, type Announcement } from './live-announcer';
import { chooseViewMode } from './node-state';
import type { RunNodeStore } from './run-store';
import { RunStoreContext, useSelectedId } from './use-run-store';
import { runStatusDisplay } from '../workspace-model';
import './workspace-graph.css';

/** Below this width the canvas is for looking only (docs/design/15 §5.7). */
export const READ_ONLY_BELOW = 768;

type CanvasModule = typeof import('./WorkspaceCanvas');
const loadCanvas = (): Promise<CanvasModule> => import('./WorkspaceCanvas');

/** Catches a failed load of the canvas chunk so the List tab stays a full way to the graph. */
class CanvasBoundary extends Component<
  { fallback: (retry: () => void) => ReactNode; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback(() => {
      this.setState({ failed: false });
      this.props.onRetry();
    });
  }
}

export type WorkspaceGraphTabProps = {
  workspaceName: string;
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  graph: WorkspaceGraphDto | undefined;
  /** The run the screen shows (picked or active or newest) and the newest run. */
  run: WorkspaceRunDto | null;
  latestRun: WorkspaceRunDto | null;
  status: WorkspaceStatusDto | undefined;
  labelOf: (memberId: string) => string;
  store: RunNodeStore;
};

/** The "Canvas" tab: run bar, lazily loaded canvas, compact node detail, legend, live regions. */
export function WorkspaceGraphTab(props: WorkspaceGraphTabProps) {
  const { t } = useT();
  const { store, members, dependencies, graph, run, latestRun, status, labelOf } = props;
  const hintId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useContainerSize(rootRef);
  const [attempt, setAttempt] = useState(0);
  const Canvas = useMemo(() => lazy(loadCanvas), [attempt]);
  const [announcement, setAnnouncement] = useState<Announcement>({ polite: null, assertive: null });

  const model = useMemo(
    () => buildGraphModel({ members, dependencies, graph, labelOf }),
    // `labelOf` is rebuilt every render by the screen; the labels it yields are what matters.
    [members, dependencies, graph, members.map((m) => labelOf(m.id)).join('\u0000')],
  );
  const modelRef = useRef(model);
  modelRef.current = model;

  // Feed the store: members first, then the watched run and the live status.
  const ids = useMemo(() => model.nodes.map((node) => node.id), [model.nodes]);
  useEffect(() => store.setMembers(ids), [store, ids]);
  const mode = chooseViewMode(run, latestRun);
  useEffect(() => store.setRun(run, mode), [store, run, mode]);
  useEffect(() => store.setLive(status), [store, status]);

  // Live regions: transitions in batches, failures and run ends at once.
  useEffect(() => {
    const nameOf = (id: string) => modelRef.current.nodes.find((n) => n.id === id)?.label ?? id;
    const announcer = new TransitionAnnouncer({
      nameOf,
      emit: (next) =>
        setAnnouncement((current) => ({
          polite: next.polite ?? current.polite,
          assertive: next.assertive ?? current.assertive,
        })),
    });
    const offTransitions = store.onTransitions((items) => announcer.push(items));
    const offEnd = store.onRunEnd((end) =>
      announcer.runEnded(end, runStatusDisplay(end.status).label),
    );
    return () => {
      offTransitions();
      offEnd();
      announcer.dispose();
    };
  }, [store]);

  const selectedId = useSelectedId(store);
  const narrow = size.width > 0 && size.width < READ_ONLY_BELOW;

  if (model.nodes.length === 0) {
    return <EmptyState title={t('wsdag.canvas.empty')} description={t('wsdag.canvas.emptyHint')} />;
  }

  return (
    <RunStoreContext.Provider value={store}>
      <div className="dwp-dag" ref={rootRef} data-narrow={narrow ? 'true' : undefined}>
        <RunBar store={store} />
        {narrow ? (
          <p className="dwp-dag-note" role="note">
            {t('wsdag.canvas.readonlyNarrow')}
          </p>
        ) : null}
        <div className="dwp-dag-body">
          <div className="dwp-dag-main">
            <CanvasBoundary
              onRetry={() => setAttempt((value) => value + 1)}
              fallback={(retry) => (
                <ErrorState
                  title={t('wsdag.canvas.loadError')}
                  description={t('wsdag.canvas.loadErrorHint')}
                  onRetry={retry}
                />
              )}
            >
              <Suspense
                fallback={
                  <div className="dwp-dag-fallback">
                    <LoadingState label={t('wsdag.canvas.loading')} />
                  </div>
                }
              >
                <Canvas model={model} store={store} hintId={hintId} name={props.workspaceName} />
              </Suspense>
            </CanvasBoundary>
            <p id={hintId} className="dwp-dag-keys">
              {t('wsdag.canvas.keys')}
            </p>
          </div>
          <NodeDetailPanel
            store={store}
            model={model}
            nodeId={selectedId}
            onClose={() => store.select(null)}
          />
        </div>
        <GraphLegend />
        <div className="dwp-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
          {announcement.polite}
        </div>
        <div className="dwp-visually-hidden" role="alert" aria-atomic="true">
          {announcement.assertive}
        </div>
      </div>
    </RunStoreContext.Provider>
  );
}
