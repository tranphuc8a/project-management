import { useMemo, useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Switch, Typography, type TableColumnsType } from 'antd';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PortListenerDto } from '@dwp/contracts';
import { listPorts, portKeys } from '../../api/ports';
import { listProjects, projectKeys } from '../../api/projects';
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
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { navigateTo } from '../../shell/navigation';
import { OwnerBadge } from '../processes/ProcessBadges';
import { describeOwner, listenerKey, ownerKind, ownerKindDescriptions } from './port-model';
import { PortBindingsPanel } from './PortBindingsPanel';
import { PortCheckPanel } from './PortCheckPanel';
import '../processes/processes.css';
import '../projects/projects.css';

export const PORT_POLL_MS = 10_000;

function OwnerCell({ listener }: { listener: PortListenerDto }) {
  const kind = ownerKind(listener.owner);
  return (
    <span className="dwp-pp-cell">
      <span className="dwp-pp-badges">
        <OwnerBadge kind={kind} />
      </span>
      {listener.owner ? (
        <Typography.Text
          type="secondary"
          className="dwp-pp-command"
          title={describeOwner(listener.owner)}
        >
          {describeOwner(listener.owner)}
        </Typography.Text>
      ) : (
        <Typography.Text type="secondary" className="dwp-pp-status">
          {listener.pid !== null ? `pid ${listener.pid} · ` : ''}
          {ownerKindDescriptions.unknown}
        </Typography.Text>
      )}
    </span>
  );
}

function ListenerActions({ listener }: { listener: PortListenerDto }) {
  const pid = listener.owner?.pid ?? listener.pid;
  if (pid === null) return <Typography.Text type="secondary">—</Typography.Text>;
  return (
    <Button
      size="small"
      onClick={() => navigateTo(`/processes?pid=${pid}`)}
      aria-label={`Xem trong Processes (process ${pid}, cổng ${listener.port})`}
    >
      Xem trong Processes
    </Button>
  );
}

function Bindings({
  listener,
  projectName,
}: {
  listener: PortListenerDto;
  projectName: (id: string) => string;
}) {
  if (listener.bindings.length === 0) {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }
  return (
    <span className="dwp-pp-cell">
      {listener.bindings.map((binding) => (
        <span key={binding.id}>
          {projectName(binding.projectId)}
          {binding.label ? ` · ${binding.label}` : ''}
        </span>
      ))}
    </span>
  );
}

function ListenerSummary({
  listener,
  projectName,
}: {
  listener: PortListenerDto;
  projectName: (id: string) => string;
}) {
  return (
    <>
      <span className="dwp-pp-cell">
        <span className="dwp-pp-port-number">Cổng {listener.port}</span>
        <span className="dwp-pp-pid">
          {listener.address} · {listener.family}
        </span>
      </span>
      <OwnerCell listener={listener} />
      <div className="dwp-pp-meta">
        <span>Gán cho:</span>
        <Bindings listener={listener} projectName={projectName} />
      </div>
      <ListenerActions listener={listener} />
    </>
  );
}

/** Listening TCP ports, their owners, the check box and the port ↔ project/action bindings. */
export function PortsScreen() {
  const queryClient = useQueryClient();
  const list = useListView('ports', { mode: 'detail' });
  const query = useDebouncedValue(list.state.search.trim(), 300);
  const [auto, setAuto] = useState(true);

  const ports = useQuery({
    queryKey: portKeys.list(query),
    queryFn: () => listPorts(query),
    placeholderData: keepPreviousData,
    refetchInterval: auto ? PORT_POLL_MS : false,
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectItems = useMemo(() => projects.data?.data ?? [], [projects.data]);
  const projectName = useMemo(() => {
    const names = new Map(projectItems.map((project) => [project.id, project.name]));
    return (id: string) => names.get(id) ?? id;
  }, [projectItems]);

  const listeners = useMemo(() => ports.data?.listeners ?? [], [ports.data]);
  const paged = usePagedItems(listeners, list, ports.data !== undefined);
  const columns: TableColumnsType<PortListenerDto> = [
    {
      title: 'Cổng',
      key: 'port',
      width: 80,
      render: (_value, listener) => <span className="dwp-pp-port-number">{listener.port}</span>,
    },
    {
      title: 'Địa chỉ',
      key: 'address',
      width: 130,
      render: (_value, listener) => (
        <span className="dwp-pp-cell">
          <span>{listener.address}</span>
          <span className="dwp-pp-pid">{listener.family}</span>
        </span>
      ),
    },
    {
      title: 'Chủ cổng',
      key: 'owner',
      render: (_value, listener) => <OwnerCell listener={listener} />,
    },
    {
      title: 'Gán cho',
      key: 'bindings',
      width: 150,
      render: (_value, listener) => <Bindings listener={listener} projectName={projectName} />,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 150,
      render: (_value, listener) => <ListenerActions listener={listener} />,
    },
  ];

  return (
    <div className="dwp-projects-screen">
      <PortCheckPanel />

      <section className="dwp-project-panel" aria-labelledby="port-list-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="port-list-heading" className="dwp-project-section-title">
            Cổng đang lắng nghe ({listeners.length})
          </Typography.Title>
        </div>
        <ListToolbar
          label="cổng"
          search={{
            value: list.state.search,
            onChange: list.setSearch,
            label: 'Tìm cổng',
            placeholder: 'Tìm theo cổng hoặc lệnh…',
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
              <label className="dwp-pp-switch">
                <Switch size="small" checked={auto} onChange={setAuto} />
                <span>Tự động làm mới (10 giây)</span>
              </label>
              <Button
                icon={<ReloadOutlined aria-hidden="true" />}
                loading={ports.isFetching && !ports.isPending}
                onClick={() => void queryClient.invalidateQueries({ queryKey: portKeys.all })}
              >
                Làm mới
              </Button>
            </>
          }
        />
        <Typography.Text type="secondary">
          Màn hình này chỉ xem và kiểm tra cổng; để dừng chủ của một cổng hãy mở process đó trong
          Processes.
        </Typography.Text>

        {ports.data && ports.data.unreadableProcesses > 0 ? (
          <Alert
            type="info"
            showIcon
            title={`${ports.data.unreadableProcesses} process không đọc được`}
            description="Backend không đủ quyền đọc các process này nên một số cổng hiển thị chủ là “Không rõ quyền”."
          />
        ) : null}

        {ports.isPending ? (
          <LoadingState label="Đang tải danh sách cổng" />
        ) : ports.isError && !ports.data ? (
          <ErrorState
            title="Không tải được danh sách cổng"
            description={ports.error.message}
            onRetry={() => void ports.refetch()}
          />
        ) : listeners.length === 0 ? (
          query ? (
            <EmptyState
              compact
              title="Không có cổng nào khớp"
              description="Thử từ khóa khác."
              action={<Button onClick={() => list.setSearch('')}>Xóa tìm kiếm</Button>}
            />
          ) : (
            <EmptyState
              compact
              title="Không có cổng TCP nào đang lắng nghe"
              description="Cổng xuất hiện ở đây khi một chương trình bắt đầu lắng nghe."
            />
          )
        ) : (
          <>
            <ListView
              items={paged.items}
              getKey={listenerKey}
              mode={list.mode}
              size={list.state.size}
              label="Cổng đang lắng nghe"
              columns={columns}
              tableWrapClassName="dwp-pp-table-wrap"
              renderRow={(listener) => (
                <ListenerSummary listener={listener} projectName={projectName} />
              )}
            />
            <ListPagination
              label="cổng"
              total={listeners.length}
              page={paged.page}
              pageSize={list.state.pageSize}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          </>
        )}
        {ports.isError && ports.data ? (
          <Typography.Text type="danger" role="alert">
            Không làm mới được danh sách: {ports.error.message}
          </Typography.Text>
        ) : null}
      </section>

      <PortBindingsPanel projects={projectItems} />
    </div>
  );
}
