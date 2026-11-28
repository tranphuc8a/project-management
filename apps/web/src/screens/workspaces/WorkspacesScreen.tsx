import { useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKSPACES_TOPIC } from '@dwp/contracts';
import type { WorkspaceDto } from '@dwp/contracts';
import { getWorkspaceStatus, listWorkspaces, workspaceKeys } from '../../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { DeleteWorkspaceModal } from './DeleteWorkspaceModal';
import { StateBadge } from './StateBadge';
import { WorkspaceFormModal } from './WorkspaceFormModal';
import { summarizeWorkspace, workspacePath } from './workspace-model';
import { pollInterval } from './useWorkspaceLive';
import '../executions/executions.css';
import '../projects/projects.css';
import './workspaces.css';

/** `/workspaces`: every workspace with its member count and overall state (from /status). */
export function WorkspacesScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const pollMs = pollInterval(connected, false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<WorkspaceDto | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
  useRealtimeTopic(WORKSPACES_TOPIC, { onEvent: refresh, onResync: refresh });

  const list = useQuery({
    queryKey: workspaceKeys.list,
    queryFn: listWorkspaces,
    refetchInterval: pollMs,
  });
  const workspaces = list.data ?? [];
  const statuses = useQueries({
    queries: workspaces.map((workspace) => ({
      queryKey: workspaceKeys.status(workspace.id),
      queryFn: () => getWorkspaceStatus(workspace.id),
      refetchInterval: pollMs,
    })),
  });

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar">
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setCreating(true)}
        >
          Tạo workspace
        </Button>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={list.isFetching && !list.isPending}
          onClick={refresh}
        >
          Làm mới
        </Button>
      </div>

      <section className="dwp-exec-panel" aria-labelledby="workspaces-heading">
        <Typography.Title level={2} id="workspaces-heading" className="dwp-exec-heading">
          Danh sách workspace
        </Typography.Title>
        {list.isPending ? (
          <LoadingState label="Đang tải workspace" />
        ) : list.isError ? (
          <ErrorState
            title="Không tải được danh sách workspace"
            description={list.error.message}
            onRetry={() => void list.refetch()}
          />
        ) : workspaces.length === 0 ? (
          <EmptyState
            compact
            title="Chưa có workspace nào"
            description="Workspace gom nhiều project để khởi động bằng một thao tác, dependency chạy trước."
            action={
              <Button type="primary" onClick={() => setCreating(true)}>
                Tạo workspace đầu tiên
              </Button>
            }
          />
        ) : (
          <ul className="dwp-exec-list" aria-label="Danh sách workspace">
            {workspaces.map((workspace, index) => {
              const status = statuses[index]?.data;
              const summary = summarizeWorkspace(status);
              return (
                <li key={workspace.id} className="dwp-exec-row">
                  <div className="dwp-exec-row-main">
                    <Button
                      type="link"
                      className="dwp-exec-link"
                      onClick={() => navigateTo(workspacePath(workspace.id))}
                    >
                      {workspace.name}
                    </Button>
                    {workspace.description ? (
                      <Typography.Text type="secondary" className="dwp-ws-description">
                        {workspace.description}
                      </Typography.Text>
                    ) : null}
                    <div className="dwp-exec-row-meta">
                      <span>
                        {summary ? `${summary.total} member` : 'Đang đọc member…'}
                        {summary && summary.total > 0 && summary.key !== 'unconfigured'
                          ? ` · ${summary.running} đang chạy`
                          : ''}
                      </span>
                      {summary ? (
                        <StateBadge display={summary} />
                      ) : statuses[index]?.isError ? (
                        <span>Không đọc được trạng thái</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="dwp-ws-actions">
                    <Button onClick={() => navigateTo(workspacePath(workspace.id))}>
                      Mở<span className="dwp-visually-hidden"> workspace {workspace.name}</span>
                    </Button>
                    <Button
                      icon={<EditOutlined aria-hidden="true" />}
                      aria-label={`Sửa workspace ${workspace.name}`}
                      onClick={() => setEditing(workspace)}
                    />
                    <Button
                      danger
                      icon={<DeleteOutlined aria-hidden="true" />}
                      aria-label={`Xóa workspace ${workspace.name}`}
                      onClick={() => setDeleting(workspace)}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {creating ? (
        <WorkspaceFormModal
          onClose={() => setCreating(false)}
          onSaved={(saved) => navigateTo(workspacePath(saved.id))}
        />
      ) : null}
      {editing ? <WorkspaceFormModal workspace={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <DeleteWorkspaceModal
          workspace={deleting}
          memberCount={
            summarizeWorkspace(
              statuses[workspaces.findIndex((item) => item.id === deleting.id)]?.data,
            )?.total ?? null
          }
          onClose={() => setDeleting(null)}
          onDeleted={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}
