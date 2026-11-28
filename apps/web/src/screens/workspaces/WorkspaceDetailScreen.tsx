import { useState } from 'react';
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
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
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
  const queryClient = useQueryClient();
  const { connected } = useWorkspaceLive(workspaceId);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [skipUnconfigured, setSkipUnconfigured] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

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
  const labelOfMember = (memberId: string, projectIdHint?: string): string => {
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
      Quay lại Workspaces
    </Button>
  );

  if (detail.isPending) return <LoadingState label="Đang tải workspace" />;
  if (detail.isError) {
    const missing = detail.error instanceof ApiClientError && detail.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState
            title="Không tìm thấy workspace"
            description="Workspace không tồn tại hoặc đã bị xóa."
          />
        ) : (
          <ErrorState
            title="Không tải được workspace"
            description={detail.error.message}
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
    : 'ngược với thứ tự khởi động';
  const failure = start.isError
    ? describeWorkspaceError(start.error, labelOf)
    : stop.isError
      ? describeWorkspaceError(stop.error, labelOf)
      : null;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setEditing(true)}>
          Sửa workspace
        </Button>
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          onClick={() => setDeleting(true)}
        >
          Xóa workspace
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
          <span>{members.length} member</span>
          <span>
            Profile chung:{' '}
            {workspace.sharedEnvProfileId ? (
              <code>{workspace.sharedEnvProfileId}</code>
            ) : (
              'không dùng'
            )}
          </span>
        </div>

        {unready ? (
          <Alert
            type="warning"
            showIcon
            icon={<WarningFilled aria-hidden="true" />}
            title={`${unready.issues.length} member chưa chạy được`}
            description={
              <>
                <ul className="dwp-ws-issues" aria-label="Member chưa cấu hình">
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
                  Bỏ qua member chưa cấu hình khi khởi động
                </Checkbox>
              </>
            }
          />
        ) : null}

        <div className="dwp-ws-controls" role="group" aria-label="Điều khiển workspace">
          <Button
            type="primary"
            icon={<CaretRightOutlined aria-hidden="true" />}
            loading={start.isPending}
            disabled={startDisabled}
            aria-describedby={startDisabled ? 'start-note' : undefined}
            onClick={() => start.mutate()}
          >
            Khởi động workspace
          </Button>
          <Popconfirm
            title={`Dừng workspace ${workspace.name}?`}
            description={
              <span className="dwp-ws-confirm">
                Dừng theo thứ tự ngược: {stopOrder}. Mọi tiến trình đang chạy của các member sẽ bị
                kết thúc (member phụ thuộc dừng trước dependency của nó) và không thử lại. Nếu đang
                khởi động, phần chưa khởi động bị hủy.
              </span>
            }
            okText="Dừng workspace"
            cancelText="Không dừng"
            okButtonProps={{ danger: true }}
            onConfirm={() => stop.mutate()}
          >
            <Button
              danger
              icon={<BorderOutlined aria-hidden="true" />}
              loading={stop.isPending}
              disabled={members.length === 0 || stop.isPending}
            >
              Dừng workspace
            </Button>
          </Popconfirm>
        </div>
        <Typography.Text type="secondary" id="start-note" className="dwp-exec-note">
          {members.length === 0
            ? 'Thêm member để có thể khởi động.'
            : busy
              ? 'Đang có lần khởi động/dừng chạy; đợi nó kết thúc.'
              : blockedByReadiness
                ? 'Chọn action cho các member chưa cấu hình hoặc bật “Bỏ qua member chưa cấu hình”.'
                : 'Một thao tác khởi động mọi member theo thứ tự phụ thuộc; không đợi service sẵn sàng hoàn toàn.'}
        </Typography.Text>
        {failure ? <InlineError title={failure.title} description={failure.description} /> : null}
      </section>

      {status.isError || runs.isError ? (
        <InlineError
          title="Không cập nhật được trạng thái"
          description={(status.error ?? runs.error)?.message ?? 'Không rõ nguyên nhân.'}
          onRetry={() => {
            void status.refetch();
            void runs.refetch();
          }}
        />
      ) : null}

      <WorkspaceRunPanel
        runs={runs.data ?? []}
        run={run}
        status={status.data}
        labelOf={(memberId, projectId) => labelOfMember(memberId, projectId)}
        selectedRunId={selectedRunId}
        onSelect={setSelectedRunId}
      />

      {graph.isPending ? (
        <LoadingState label="Đang tải đồ thị phụ thuộc" />
      ) : graph.isError ? (
        <ErrorState
          title="Không tải được đồ thị phụ thuộc"
          description={graph.error.message}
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
