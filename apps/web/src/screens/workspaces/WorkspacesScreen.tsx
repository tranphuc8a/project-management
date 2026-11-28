import { useMemo, useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Typography, type TableColumnsType } from 'antd';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKSPACES_TOPIC } from '@dwp/contracts';
import type { WorkspaceDto, WorkspaceStatusDto } from '@dwp/contracts';
import { getWorkspaceStatus, listWorkspaces, workspaceKeys } from '../../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import {
  EmptyState,
  ErrorState,
  ListPagination,
  ListToolbar,
  ListView,
  LoadingState,
  useListView,
  usePagedItems,
} from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { DeleteWorkspaceModal } from './DeleteWorkspaceModal';
import { StateBadge } from './StateBadge';
import { WorkspaceFormModal } from './WorkspaceFormModal';
import { summarizeWorkspace, workspacePath } from './workspace-model';
import { pollInterval } from './useWorkspaceLive';
import '../executions/executions.css';
import '../projects/projects.css';
import './workspaces.css';

type StatusView = WorkspaceStatusDto | undefined;

function WorkspaceMeta({ status, failed }: { status: StatusView; failed: boolean }) {
  const summary = summarizeWorkspace(status);
  return (
    <div className="dwp-exec-row-meta">
      <span>
        {summary ? `${summary.total} member` : 'Đang đọc member…'}
        {summary && summary.total > 0 && summary.key !== 'unconfigured'
          ? ` · ${summary.running} đang chạy`
          : ''}
      </span>
      {summary ? (
        <StateBadge display={summary} />
      ) : failed ? (
        <span>Không đọc được trạng thái</span>
      ) : null}
    </div>
  );
}

/** `/workspaces`: every workspace with its member count and overall state (from /status). */
export function WorkspacesScreen() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const pollMs = pollInterval(connected, false);
  const list = useListView('workspaces', { mode: 'list' });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<WorkspaceDto | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceDto | null>(null);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
  useRealtimeTopic(WORKSPACES_TOPIC, { onEvent: refresh, onResync: refresh });

  const query = useQuery({
    queryKey: workspaceKeys.list,
    queryFn: listWorkspaces,
    refetchInterval: pollMs,
  });
  const all = useMemo(() => query.data ?? [], [query.data]);
  const needle = list.state.search.trim().toLowerCase();
  const workspaces = useMemo(
    () =>
      needle === ''
        ? all
        : all.filter((item) => `${item.name} ${item.description}`.toLowerCase().includes(needle)),
    [all, needle],
  );
  const paged = usePagedItems(workspaces, list, query.isSuccess);
  // Status (member count, overall state) is read only for the workspaces on screen.
  const statuses = useQueries({
    queries: paged.items.map((workspace) => ({
      queryKey: workspaceKeys.status(workspace.id),
      queryFn: () => getWorkspaceStatus(workspace.id),
      refetchInterval: pollMs,
    })),
  });
  const statusOf = (id: string) => {
    const index = paged.items.findIndex((item) => item.id === id);
    return { data: statuses[index]?.data, failed: statuses[index]?.isError ?? false };
  };

  const actionsOf = (workspace: WorkspaceDto) => (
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
  );
  const columns: TableColumnsType<WorkspaceDto> = [
    {
      title: 'Workspace',
      key: 'name',
      render: (_value, workspace) => (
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
        </div>
      ),
    },
    {
      title: 'Member và trạng thái',
      key: 'status',
      width: 260,
      render: (_value, workspace) => {
        const { data, failed } = statusOf(workspace.id);
        return <WorkspaceMeta status={data} failed={failed} />;
      },
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 200,
      render: (_value, workspace) => actionsOf(workspace),
    },
  ];

  return (
    <div className="dwp-projects-screen">
      <ListToolbar
        label="workspace"
        search={{
          value: list.state.search,
          onChange: list.setSearch,
          label: 'Tìm workspace',
          placeholder: 'Tìm theo tên hoặc mô tả…',
        }}
        onReset={list.reset}
        activeFilters={list.activeFilters}
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
        actions={
          <>
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={() => setCreating(true)}
            >
              Tạo workspace
            </Button>
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              loading={query.isFetching && !query.isPending}
              onClick={refresh}
            >
              Làm mới
            </Button>
          </>
        }
      />

      <section className="dwp-exec-panel" aria-labelledby="workspaces-heading">
        <Typography.Title level={2} id="workspaces-heading" className="dwp-exec-heading">
          Danh sách workspace
        </Typography.Title>
        {query.isPending ? (
          <LoadingState label="Đang tải workspace" />
        ) : query.isError ? (
          <ErrorState
            title="Không tải được danh sách workspace"
            description={query.error.message}
            onRetry={() => void query.refetch()}
          />
        ) : all.length === 0 ? (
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
        ) : workspaces.length === 0 ? (
          <EmptyState
            compact
            title="Không có workspace khớp từ khóa"
            action={<Button onClick={() => list.setSearch('')}>Xóa tìm kiếm</Button>}
          />
        ) : (
          <>
            <ListView
              items={paged.items}
              getKey={(workspace) => workspace.id}
              mode={list.mode}
              size={list.state.size}
              label="Danh sách workspace"
              rowClassName="dwp-exec-row"
              columns={columns}
              renderRow={(workspace) => {
                const { data, failed } = statusOf(workspace.id);
                return (
                  <>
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
                      <WorkspaceMeta status={data} failed={failed} />
                    </div>
                    {actionsOf(workspace)}
                  </>
                );
              }}
            />
            <ListPagination
              label="workspace"
              total={workspaces.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          </>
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
          memberCount={summarizeWorkspace(statusOf(deleting.id).data)?.total ?? null}
          onClose={() => setDeleting(null)}
          onDeleted={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}
