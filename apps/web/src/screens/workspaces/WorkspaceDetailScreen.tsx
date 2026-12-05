import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  BorderOutlined,
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Alert, Button, Checkbox, Popconfirm, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceRunDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { useWorkspaceDagEnabled } from '../../api/features';
import { listProjects, projectKeys } from '../../api/projects';
import {
  getWorkspace,
  getWorkspaceGraph,
  getWorkspaceReadiness,
  getWorkspaceStatus,
  listWorkspaceRuns,
  startWorkspace,
  stopWorkspace,
  workspaceKeys,
} from '../../api/workspaces';
import { EmptyState, ErrorState, InlineError, LoadingState, TabStrip } from '../../design-system';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { NodeActionsProvider } from './graph/detail/use-node-actions';
import { RunNodeStore } from './graph/run-store';
import { WorkspaceGraphTab } from './graph/WorkspaceGraphTab';
import { useGraphTab, isGraphTab, readRunNodeParams } from './graph/use-graph-tab';
import { LazyTab, loadCompare, loadTimeline } from './graph/timeline/LazyTab';
import { StateBadge } from './StateBadge';
import { DeleteWorkspaceModal } from './DeleteWorkspaceModal';
import { WorkspaceFormModal } from './WorkspaceFormModal';
import { WorkspaceGraphPanel } from './WorkspaceGraphPanel';
import { WorkspaceMembersPanel } from './WorkspaceMembersPanel';
import { WorkspaceRunPanel } from './WorkspaceRunPanel';
import { pollInterval, useWorkspaceLive } from './useWorkspaceLive';
import {
  buildStartRequest,
  describeWorkspaceError,
  isRunActive,
  issueText,
  memberLabel,
  pickRun,
  stopOrderText,
  summarizeWorkspace,
  upsertRun,
} from './workspace-model';
import '../executions/executions.css';
import '../projects/projects.css';
import './workspaces.css';

export function WorkspaceDetailScreen({ workspaceId }: { workspaceId: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  // State of every node outside the query cache: the canvas wakes one card per change.
  const store = useMemo(() => new RunNodeStore(), []);
  const { connected } = useWorkspaceLive(workspaceId, store);
  const [graphTab, setGraphTab] = useGraphTab();
  // `DWP_WORKSPACE_DAG=0` takes the canvas away: the list view is then the whole graph UI.
  const dagEnabled = useWorkspaceDagEnabled();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [skipUnconfigured, setSkipUnconfigured] = useState(false);
  // A notification link (`?run=…&node=…`) opens that run with the node selected.
  const [linked] = useState(() => readRunNodeParams(window.location.search));
  const [selectedRunId, setSelectedRunId] = useState<string | null>(linked.runId);
  useEffect(() => {
    if (linked.nodeId) store.select(linked.nodeId);
  }, [linked, store]);

  const detail = useQuery({
    queryKey: workspaceKeys.detail(workspaceId),
    queryFn: () => getWorkspace(workspaceId),
    refetchInterval: pollInterval(connected, false),
  });
  const graph = useQuery({
    queryKey: workspaceKeys.graph(workspaceId),
    queryFn: () => getWorkspaceGraph(workspaceId),
    enabled: detail.isSuccess,
  });
  const readiness = useQuery({
    queryKey: workspaceKeys.readiness(workspaceId),
    queryFn: () => getWorkspaceReadiness(workspaceId),
    enabled: detail.isSuccess,
  });
  const runs = useQuery({
    queryKey: workspaceKeys.runs(workspaceId),
    queryFn: () => listWorkspaceRuns(workspaceId),
    enabled: detail.isSuccess,
    refetchInterval: (query) =>
      pollInterval(
        connected,
        (query.state.data ?? []).some((run) => isRunActive(run)),
      ),
  });
  const activeRun = (runs.data ?? []).find((run) => isRunActive(run));
  const status = useQuery({
    queryKey: workspaceKeys.status(workspaceId),
    queryFn: () => getWorkspaceStatus(workspaceId),
    enabled: detail.isSuccess,
    refetchInterval: pollInterval(connected, activeRun !== undefined),
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });

  const members = detail.data?.members ?? [];
  const dependencies = detail.data?.dependencies ?? [];
  const projectNames = new Map((projects.data?.data ?? []).map((item) => [item.id, item.name]));
  const readinessByMember = new Map((readiness.data?.members ?? []).map((m) => [m.memberId, m]));
  const defaultNameOf = (memberId: string, projectIdHint?: string): string => {
    const member = members.find((item) => item.id === memberId);
    const info = readinessByMember.get(memberId);
    const projectId = member?.projectId ?? projectIdHint ?? memberId;
    return memberLabel({
      projectId,
      projectName: info?.projectName ?? projectNames.get(projectId),
      actionId: member?.actionId,
      actionName: info?.actionName,
    });
  };
  // A member's own label (set on the canvas) wins over "project · action".
  const labelOfMember = (memberId: string, projectIdHint?: string): string =>
    members.find((item) => item.id === memberId)?.label ?? defaultNameOf(memberId, projectIdHint);
  const labelOf = (memberId: string) => labelOfMember(memberId);

  const onRunStarted = (run: WorkspaceRunDto) => {
    queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) =>
      upsertRun(old, run),
    );
    setSelectedRunId(run.id);
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
  };
  const start = useMutation({
    mutationFn: () => startWorkspace(workspaceId, buildStartRequest(skipUnconfigured)),
    onSuccess: onRunStarted,
  });
  const stop = useMutation({
    mutationFn: () => stopWorkspace(workspaceId),
    onSuccess: onRunStarted,
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/workspaces')}
    >
      {t('ws.detail.back')}
    </Button>
  );

  if (detail.isPending) return <LoadingState label={t('ws.detail.loading')} />;
  if (detail.isError) {
    const missing = detail.error instanceof ApiClientError && detail.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState title={t('ws.detail.notFound')} description={t('ws.detail.notFoundHint')} />
        ) : (
          <ErrorState
            title={t('ws.detail.loadError')}
            description={describeWorkspaceError(detail.error, labelOf).description}
            onRetry={() => void detail.refetch()}
          />
        )}
      </div>
    );
  }

  const workspace = detail.data.workspace;
  const summary = summarizeWorkspace(status.data);
  const busy = activeRun !== undefined || summary?.key === 'busy';
  const run = pickRun(runs.data ?? [], selectedRunId);
  const unready = readiness.data && !readiness.data.ready ? readiness.data : null;
  const blockedByReadiness = unready !== null && !skipUnconfigured;
  const startDisabled = members.length === 0 || busy || blockedByReadiness;
  const stopOrder = graph.data
    ? stopOrderText(graph.data.stopOrder, labelOf)
    : t('ws.stopOrder.default');
  const failure = start.isError
    ? describeWorkspaceError(start.error, labelOf)
    : stop.isError
      ? describeWorkspaceError(stop.error, labelOf)
      : null;

  const listView = (
    <div className="dwp-projects-screen">
      {graph.isPending ? (
        <LoadingState label={t('ws.detail.graphLoading')} />
      ) : graph.isError ? (
        <ErrorState
          title={t('ws.detail.graphError')}
          description={describeWorkspaceError(graph.error, labelOf).description}
          onRetry={() => void graph.refetch()}
        />
      ) : (
        <WorkspaceGraphPanel members={members} graph={graph.data} labelOf={labelOf} />
      )}
      <WorkspaceMembersPanel
        workspaceId={workspaceId}
        members={members}
        dependencies={dependencies}
        status={status.data}
        labelOf={labelOf}
        locked={busy}
      />
    </div>
  );

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setEditing(true)}>
          {t('ws.detail.edit')}
        </Button>
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          onClick={() => setDeleting(true)}
        >
          {t('ws.detail.delete')}
        </Button>
      </div>

      <section className="dwp-exec-panel" aria-labelledby="workspace-title">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="workspace-title" className="dwp-exec-heading">
            {workspace.name}
          </Typography.Title>
          {summary ? <StateBadge display={summary} /> : null}
        </div>
        {workspace.description ? (
          <Typography.Paragraph type="secondary" className="dwp-ws-description">
            {workspace.description}
          </Typography.Paragraph>
        ) : null}
        <div className="dwp-exec-row-meta">
          <span>{t('workspaces.fact.members', { n: members.length })}</span>
          <span>
            {t('ws.detail.sharedProfile')}{' '}
            {workspace.sharedEnvProfileId ? (
              <code>{workspace.sharedEnvProfileId}</code>
            ) : (
              t('ws.detail.sharedNone')
            )}
          </span>
        </div>

        {unready ? (
          <Alert
            type="warning"
            showIcon
            icon={<WarningFilled aria-hidden="true" />}
            title={t('ws.detail.unready', { n: unready.issues.length })}
            description={
              <>
                <ul className="dwp-ws-issues" aria-label={t('ws.detail.unreadyAria')}>
                  {unready.issues.map((issue) => (
                    <li key={issue.memberId}>
                      {labelOf(issue.memberId)}: {issueText(issue.code)}
                    </li>
                  ))}
                </ul>
                <Checkbox
                  checked={skipUnconfigured}
                  onChange={(event) => setSkipUnconfigured(event.target.checked)}
                >
                  {t('ws.detail.skipUnconfigured')}
                </Checkbox>
              </>
            }
          />
        ) : null}

        <div className="dwp-ws-controls" role="group" aria-label={t('ws.detail.controlsAria')}>
          <Button
            type="primary"
            icon={<CaretRightOutlined aria-hidden="true" />}
            loading={start.isPending}
            disabled={startDisabled}
            aria-describedby={startDisabled ? 'start-note' : undefined}
            onClick={() => start.mutate()}
          >
            {t('ws.detail.start')}
          </Button>
          <Popconfirm
            title={t('ws.detail.stopTitle', { name: workspace.name })}
            description={
              <span className="dwp-ws-confirm">
                {t('ws.detail.stopDesc', { order: stopOrder })}
              </span>
            }
            okText={t('ws.detail.stopOk')}
            cancelText={t('ws.detail.stopCancel')}
            okButtonProps={{ danger: true }}
            onConfirm={() => stop.mutate()}
          >
            <Button
              danger
              icon={<BorderOutlined aria-hidden="true" />}
              loading={stop.isPending}
              disabled={members.length === 0 || stop.isPending}
            >
              {t('ws.detail.stop')}
            </Button>
          </Popconfirm>
        </div>
        <Typography.Text type="secondary" id="start-note" className="dwp-exec-note">
          {members.length === 0
            ? t('ws.detail.note.noMembers')
            : busy
              ? t('ws.detail.note.busy')
              : blockedByReadiness
                ? t('ws.detail.note.unready')
                : t('ws.detail.note.ready')}
        </Typography.Text>
        {failure ? <InlineError title={failure.title} description={failure.description} /> : null}
      </section>

      {status.isError || runs.isError ? (
        <InlineError
          title={t('ws.detail.statusError')}
          description={describeWorkspaceError(status.error ?? runs.error, labelOf).description}
          onRetry={() => {
            void status.refetch();
            void runs.refetch();
          }}
        />
      ) : null}

      <NodeActionsProvider
        workspaceId={workspaceId}
        store={store}
        members={members}
        dependencies={dependencies}
        runs={runs.data ?? []}
        labelOf={labelOf}
        onRunStarted={onRunStarted}
      >
        <WorkspaceRunPanel
          runs={runs.data ?? []}
          run={run}
          status={status.data}
          labelOf={(memberId, projectId) => labelOfMember(memberId, projectId)}
          selectedRunId={selectedRunId}
          onSelect={setSelectedRunId}
        />

        {dagEnabled ? (
          <TabStrip
            label={t('wsdag.tab.label')}
            idPrefix="ws-graph-tab"
            active={graphTab}
            onChange={(key) => setGraphTab(isGraphTab(key) ? key : 'list')}
            tabs={[
              { key: 'list', label: t('wsdag.tab.list'), render: () => listView },
              {
                key: 'canvas',
                label: t('wsdag.tab.canvas'),
                render: () => (
                  <WorkspaceGraphTab
                    workspaceId={workspaceId}
                    workspace={workspace}
                    busy={busy}
                    defaultNameOf={defaultNameOf}
                    workspaceName={workspace.name}
                    members={members}
                    dependencies={dependencies}
                    graph={graph.data}
                    run={run}
                    latestRun={(runs.data ?? [])[0] ?? null}
                    status={status.data}
                    labelOf={labelOf}
                    store={store}
                  />
                ),
              },
              {
                key: 'timeline',
                label: t('wsdag.tab.timeline'),
                render: () => (
                  <LazyTab
                    load={loadTimeline}
                    props={{
                      members,
                      dependencies,
                      graph: graph.data,
                      runs: runs.data ?? [],
                      run,
                      latestRun: (runs.data ?? [])[0] ?? null,
                      status: status.data,
                      labelOf,
                      store,
                      onSelectRun: setSelectedRunId,
                    }}
                  />
                ),
              },
              {
                key: 'compare',
                label: t('wsdag.tab.compare'),
                render: () => (
                  <LazyTab
                    load={loadCompare}
                    props={{
                      runs: runs.data ?? [],
                      dependencies,
                      labelOf: (memberId: string, fallback: string) =>
                        members.some((item) => item.id === memberId) ? labelOf(memberId) : fallback,
                    }}
                  />
                ),
              },
            ]}
          />
        ) : (
          listView
        )}
      </NodeActionsProvider>

      {editing ? (
        <WorkspaceFormModal workspace={workspace} onClose={() => setEditing(false)} />
      ) : null}
      {deleting ? (
        <DeleteWorkspaceModal
          workspace={workspace}
          memberCount={members.length}
          onClose={() => setDeleting(false)}
          onDeleted={() => navigateTo('/workspaces')}
        />
      ) : null}
    </div>
  );
}
