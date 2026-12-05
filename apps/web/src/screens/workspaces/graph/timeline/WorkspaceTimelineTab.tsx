import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  WorkspaceDependencyDto,
  WorkspaceGraphDto,
  WorkspaceMemberDto,
  WorkspaceRunDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { EmptyState } from '../../../../design-system';
import { useT } from '../../../../i18n';
import { formatDuration } from '../../../executions/execution-state';
import { memberLabel, operationLabel, runStatusDisplay } from '../../workspace-model';
import { buildGraphModel } from '../graph-model';
import { NodeDetailPanel } from '../NodeDetailPanel';
import { chooseViewMode } from '../node-state';
import type { RunNodeStore } from '../run-store';
import { RunStoreContext, useSelectedId } from '../use-run-store';
import { useSecondTick } from '../use-second-tick';
import { GanttChart } from './GanttChart';
import { TimelineTable } from './TimelineTable';
import { buildGantt } from './gantt-model';
import { runOptionLabel, runWallMs, wallText } from './run-label';
import './timeline.css';

export type WorkspaceTimelineTabProps = {
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  graph: WorkspaceGraphDto | undefined;
  runs: readonly WorkspaceRunDto[];
  /** The run the screen shows (picked, active or newest) and the newest run. */
  run: WorkspaceRunDto | null;
  latestRun: WorkspaceRunDto | null;
  status: WorkspaceStatusDto | undefined;
  labelOf: (memberId: string) => string;
  store: RunNodeStore;
  /** Picks the run the screen (and the node detail panel) shows. */
  onSelectRun: (runId: string) => void;
};

/**
 * The "Timeline" tab: a Gantt chart of one stored run (real start/end of every node, attempts,
 * the critical path measured from those times), a text table of the same data and the node detail
 * panel of the canvas. It lazy-loads with the screen's tab, so the main bundle does not grow.
 */
export default function WorkspaceTimelineTab(props: WorkspaceTimelineTabProps) {
  const { t } = useT();
  const { store, members, dependencies, graph, run, latestRun, status, labelOf, runs } = props;
  const [zoom, setZoom] = useState(1);
  const selectedId = useSelectedId(store);

  // The detail panel reads the shared store: make sure it watches this run even when the canvas
  // tab was never opened (the canvas tab feeds the store the same way).
  const model = useMemo(
    () => buildGraphModel({ members, dependencies, graph, labelOf }),
    // `labelOf` is rebuilt every render by the screen; the labels it yields are what matters.
    [members, dependencies, graph, members.map((m) => labelOf(m.id)).join('\u0000')],
  );
  const ids = useMemo(() => model.nodes.map((node) => node.id), [model.nodes]);
  const fed = useRef(false);
  useEffect(() => {
    // The canvas tab owns the member list while it is drafting: only seed an empty store.
    if (!fed.current) {
      fed.current = true;
      if (store.allViews().length > 0) return;
    }
    store.setMembers(ids);
  }, [store, ids]);
  const mode = chooseViewMode(run, latestRun);
  useEffect(() => store.setRun(run, mode), [store, run, mode]);
  useEffect(() => store.setLive(status), [store, status]);

  const live = run?.status === 'in_progress';
  const tick = useSecondTick(live === true);
  const now = tick || Date.now();

  const memberName = (runMemberId: string): string => labelOf(runMemberId);
  const gantt = useMemo(
    () =>
      run
        ? buildGantt({
            run,
            dependencies,
            labelOf: (member) =>
              members.some((m) => m.id === member.memberId)
                ? labelOf(member.memberId)
                : memberLabel({
                    projectId: member.projectId,
                    projectName: member.projectName,
                    actionId: member.actionId,
                    actionName: member.actionName,
                  }),
            now,
          })
        : null,
    [run, dependencies, members, now, members.map((m) => labelOf(m.id)).join('\u0000')],
  );
  const nameOf = (memberId: string): string => {
    const fromRun = run?.members.find((m) => m.memberId === memberId);
    return members.some((m) => m.id === memberId) || !fromRun
      ? memberName(memberId)
      : memberLabel({
          projectId: fromRun.projectId,
          projectName: fromRun.projectName,
          actionId: fromRun.actionId,
          actionName: fromRun.actionName,
        });
  };

  if (runs.length === 0 || !run || !gantt) {
    return (
      <div className="dwp-tl" data-testid="tl-empty">
        <EmptyState title={t('wsdag.tl.empty')} description={t('wsdag.tl.emptyHint')} />
      </div>
    );
  }

  const critical = gantt.critical;
  const select = (memberId: string) => store.select(memberId);

  return (
    <RunStoreContext.Provider value={store}>
      <div className="dwp-tl" data-testid="tl-tab">
        <div className="dwp-tl-toolbar">
          <label className="dwp-tl-field">
            <span>{t('wsdag.tl.run.label')}</span>
            <select
              className="dwp-tl-select"
              value={run.id}
              onChange={(event) => props.onSelectRun(event.target.value)}
              data-testid="tl-run-select"
            >
              {runs.map((item) => (
                <option key={item.id} value={item.id}>
                  {runOptionLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <p className="dwp-tl-summary" data-testid="tl-summary">
            {t('wsdag.tl.summary', {
              status: runStatusDisplay(run.status).label,
              operation: operationLabel(run.operation),
              n: gantt.rows.length,
              total: wallText(runWallMs(run)),
            })}
          </p>
        </div>

        <div className="dwp-dag-body">
          <div className="dwp-dag-main">
            {gantt.rows.length === 0 ? (
              <EmptyState
                title={t('wsdag.tl.noneStarted')}
                description={t('wsdag.tl.noneStartedHint')}
              />
            ) : (
              <GanttChart
                model={gantt}
                labelOf={nameOf}
                selectedId={selectedId}
                onSelect={select}
                zoom={zoom}
                onZoom={setZoom}
              />
            )}

            <section
              className="dwp-tl-critical"
              aria-labelledby="tl-critical-title"
              data-testid="tl-critical"
            >
              <h4 id="tl-critical-title" className="dwp-tl-h">
                {t('wsdag.tl.critical.title')}
              </h4>
              {critical && critical.path.length > 0 ? (
                <>
                  <ol className="dwp-tl-path">
                    {critical.path.map((memberId) => (
                      <li key={memberId}>
                        <button
                          type="button"
                          className="dwp-tl-link"
                          onClick={() => select(memberId)}
                        >
                          {nameOf(memberId)}
                        </button>
                      </li>
                    ))}
                  </ol>
                  <p className="dwp-tl-muted">
                    {t('wsdag.tl.critical.detail', {
                      span: formatDuration(critical.spanMs),
                      busy: formatDuration(critical.busyMs),
                      wait: formatDuration(critical.waitMs),
                    })}
                  </p>
                </>
              ) : (
                <p className="dwp-tl-muted">{t('wsdag.tl.critical.none')}</p>
              )}
              <p className="dwp-tl-muted">{t('wsdag.tl.critical.hint')}</p>
            </section>

            <details className="dwp-tl-legend">
              <summary>{t('wsdag.tl.legend.title')}</summary>
              <ul>
                {(['solid', 'hatched', 'dotted', 'dashed', 'striped'] as const).map((line) => (
                  <li key={line}>
                    <span className="dwp-tl-swatch" data-line={line} aria-hidden="true" />
                    {t(`wsdag.tl.legend.${line}`)}
                  </li>
                ))}
                <li>
                  <span className="dwp-tl-swatch" data-critical="true" aria-hidden="true" />
                  {t('wsdag.tl.legend.critical')}
                </li>
              </ul>
            </details>

            <TimelineTable
              model={gantt}
              labelOf={nameOf}
              selectedId={selectedId}
              onSelect={select}
            />
          </div>
          <NodeDetailPanel
            store={store}
            model={model}
            nodeId={selectedId}
            onClose={() => store.select(null)}
          />
        </div>
      </div>
    </RunStoreContext.Provider>
  );
}
