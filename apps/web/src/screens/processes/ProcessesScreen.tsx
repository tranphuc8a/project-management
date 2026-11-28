import { formatTime } from '../../i18n';
import { useCallback, useMemo, useState } from 'react';
import { BorderOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Radio, Switch, Typography, type TableColumnsType } from 'antd';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProcessDto, ProcessScope } from '@dwp/contracts';
import { listProcesses, processKeys } from '../../api/processes';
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
  VisuallyHidden,
} from '../../design-system';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { navigateTo } from '../../shell/navigation';
import { formatDuration } from '../executions/execution-state';
import {
  arrangeProcesses,
  canStop,
  commandLine,
  countByStatus,
  filterByStatus,
  formatBytes,
  matchesProcessQuery,
  processStatusLabel,
  processTitle,
  PROCESS_STATUSES,
  stopBlockReason,
  type StatusFilter,
} from './process-model';
import { ProcessDetailDrawer } from './ProcessDetailDrawer';
import { ProcessStatusBadge, ProtectedBadge } from './ProcessBadges';
import { StopProcessDialog } from './StopProcessDialog';
import './processes.css';
import '../executions/executions.css';
import '../projects/projects.css';

export const PROCESS_LIST_LIMIT = 500;
export const PROCESS_POLL_MS = 5000;

function Relation({
  process,
  projectName,
}: {
  process: ProcessDto;
  projectName: (id: string) => string;
}) {
  if (!process.projectId && !process.executionId) {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }
  return (
    <span className="dwp-pp-cell">
      {process.projectId ? (
        <Button
          type="link"
          className="dwp-pp-link"
          onClick={() => navigateTo(`/projects/${encodeURIComponent(process.projectId as string)}`)}
          aria-label={`Mở project ${projectName(process.projectId)}`}
        >
          {projectName(process.projectId)}
        </Button>
      ) : null}
      {process.executionId ? (
        <Button
          type="link"
          className="dwp-pp-link"
          onClick={() =>
            navigateTo(`/executions/${encodeURIComponent(process.executionId as string)}`)
          }
          aria-label={`Mở execution của process ${process.pid}`}
        >
          Execution
        </Button>
      ) : null}
    </span>
  );
}

function Resources({ process }: { process: ProcessDto }) {
  return (
    <span className="dwp-pp-cell">
      <span>CPU {process.cpuTimeMs === null ? '—' : formatDuration(process.cpuTimeMs)}</span>
      <span>RSS {formatBytes(process.rssBytes)}</span>
    </span>
  );
}

function RowActions({
  process,
  onOpen,
  onStop,
}: {
  process: ProcessDto;
  onOpen: () => void;
  onStop: () => void;
}) {
  const reason = stopBlockReason(process);
  return (
    <span className="dwp-pp-actions">
      <Button size="small" onClick={onOpen} aria-label={`Chi tiết process ${process.pid}`}>
        Chi tiết
      </Button>
      {canStop(process) ? (
        <Button
          size="small"
          danger
          icon={<BorderOutlined aria-hidden="true" />}
          onClick={onStop}
          aria-label={`Dừng process ${process.pid} ${processTitle(process)}`}
        >
          Dừng
        </Button>
      ) : (
        <span className="dwp-pp-blocked">
          Không thể dừng
          <VisuallyHidden>: {reason}</VisuallyHidden>
        </span>
      )}
    </span>
  );
}

function ProcessIdentity({ process, onOpen }: { process: ProcessDto; onOpen: () => void }) {
  return (
    <span className="dwp-pp-cell dwp-pp-depth" style={{ paddingInlineStart: process.depth * 12 }}>
      <span className="dwp-pp-title-row">
        <Button
          type="link"
          className="dwp-pp-link"
          onClick={onOpen}
          aria-label={`Mở chi tiết process ${process.pid} ${processTitle(process)}`}
        >
          {processTitle(process)}
        </Button>
        <span className="dwp-pp-pid">pid {process.pid}</span>
      </span>
      <Typography.Text type="secondary" className="dwp-pp-command" title={commandLine(process)}>
        {commandLine(process)}
      </Typography.Text>
      <span className="dwp-pp-meta">
        {process.user ? <span>user {process.user}</span> : null}
        {process.rootPid !== null && process.ppid !== null ? (
          <span>con của pid {process.ppid}</span>
        ) : null}
      </span>
    </span>
  );
}

function StatusCell({ process }: { process: ProcessDto }) {
  return (
    <span className="dwp-pp-badges">
      <ProcessStatusBadge status={process.status} />
      {process.protected ? <ProtectedBadge /> : null}
    </span>
  );
}

type ListProps = {
  rows: ProcessDto[];
  projectName: (id: string) => string;
  onOpen: (process: ProcessDto) => void;
  onStop: (process: ProcessDto) => void;
};

function processColumns({
  projectName,
  onOpen,
  onStop,
}: Omit<ListProps, 'rows'>): TableColumnsType<ProcessDto> {
  return [
    {
      title: 'Process',
      key: 'process',
      render: (_value, process) => (
        <ProcessIdentity process={process} onOpen={() => onOpen(process)} />
      ),
    },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 130,
      render: (_value, process) => <StatusCell process={process} />,
    },
    {
      title: 'Liên quan',
      key: 'relation',
      width: 120,
      render: (_value, process) => <Relation process={process} projectName={projectName} />,
    },
    {
      title: 'Tài nguyên',
      key: 'resources',
      width: 100,
      render: (_value, process) => <Resources process={process} />,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 150,
      render: (_value, process) => (
        <RowActions
          process={process}
          onOpen={() => onOpen(process)}
          onStop={() => onStop(process)}
        />
      ),
    },
  ];
}

function ProcessSummary({
  process,
  projectName,
  onOpen,
  onStop,
}: Omit<ListProps, 'rows'> & { process: ProcessDto }) {
  return (
    <>
      <ProcessIdentity process={process} onOpen={() => onOpen(process)} />
      <div className="dwp-project-card-meta">
        <StatusCell process={process} />
      </div>
      <div className="dwp-pp-meta">
        <Resources process={process} />
        <Relation process={process} projectName={projectName} />
      </div>
      <RowActions process={process} onOpen={() => onOpen(process)} onStop={() => onStop(process)} />
    </>
  );
}

/** Processes the portal manages, plus (on request) every process of the machine. */
export function ProcessesScreen({ initialPid }: { initialPid?: number | undefined }) {
  const queryClient = useQueryClient();
  const narrow = useNarrowViewport();
  const list = useListView('processes', {
    mode: 'detail',
    filters: { scope: 'portal', status: 'all' },
  });
  const scope: ProcessScope = list.filter('scope') === 'all' ? 'all' : 'portal';
  const status = (list.filter('status') || 'all') as StatusFilter;
  const search = list.state.search;
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [auto, setAuto] = useState(true);
  const [selectedPid, setSelectedPid] = useState<number | null>(initialPid ?? null);
  const [stopTarget, setStopTarget] = useState<ProcessDto | null>(null);
  const pollMs = auto ? PROCESS_POLL_MS : false;

  const data = useQuery({
    queryKey: processKeys.list({ scope, query: debouncedSearch, limit: PROCESS_LIST_LIMIT }),
    queryFn: () => listProcesses({ scope, query: debouncedSearch, limit: PROCESS_LIST_LIMIT }),
    placeholderData: keepPreviousData,
    refetchInterval: pollMs,
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );
  const projectName = useCallback((id: string) => projectNames.get(id) ?? id, [projectNames]);

  // Typing filters the loaded rows at once; the debounced query then refreshes them from the server.
  const matching = useMemo(
    () =>
      (data.data?.processes ?? []).filter((item) => matchesProcessQuery(item, search, projectName)),
    [data.data, search, projectName],
  );
  const counts = useMemo(() => countByStatus(matching), [matching]);
  const rows = useMemo(
    () => arrangeProcesses(filterByStatus(matching, status)),
    [matching, status],
  );
  const filtered = search.trim() !== '' || status !== 'all';
  const paged = usePagedItems(rows, list, data.data !== undefined);
  const rowProps = {
    projectName,
    onOpen: (item: ProcessDto) => setSelectedPid(item.pid),
    onStop: setStopTarget,
  };
  const columns = processColumns(rowProps);

  const refresh = () => void queryClient.invalidateQueries({ queryKey: processKeys.all });
  const updatedAt = data.dataUpdatedAt ? formatTime(data.dataUpdatedAt, { hour12: false }) : null;

  return (
    <div className="dwp-projects-screen">
      <ListToolbar
        label="process"
        search={{
          value: search,
          onChange: list.setSearch,
          label: 'Tìm process',
          placeholder: 'Tìm theo pid, tên, lệnh, user, project…',
        }}
        mode={list.state.mode}
        effectiveMode={list.mode}
        onModeChange={list.setMode}
        size={list.state.size}
        onSizeChange={list.setSize}
        filters={
          <div role="group" aria-label="Phạm vi process">
            <Radio.Group
              optionType="button"
              value={scope}
              onChange={(event) =>
                list.setFilters({ scope: event.target.value as ProcessScope, status: null })
              }
              options={[
                { value: 'portal', label: 'Của portal' },
                { value: 'all', label: 'Tất cả process' },
              ]}
            />
          </div>
        }
        actions={
          <>
            <label className="dwp-pp-switch">
              <Switch size="small" checked={auto} onChange={setAuto} />
              <span>Tự động làm mới (5 giây)</span>
            </label>
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              loading={data.isFetching && !data.isPending}
              onClick={refresh}
            >
              Làm mới
            </Button>
          </>
        }
      />

      <div className="dwp-pp-filter-group" role="group" aria-label="Lọc theo trạng thái process">
        <Radio.Group
          size="small"
          optionType="button"
          value={status}
          onChange={(event) => list.setFilter('status', event.target.value as StatusFilter)}
          options={[
            { value: 'all', label: `Tất cả (${counts.all})` },
            ...PROCESS_STATUSES.map((value) => ({
              value,
              label: `${processStatusLabel(value)} (${counts[value]})`,
            })),
          ]}
        />
        <Typography.Text type="secondary" className="dwp-pp-status">
          {scope === 'all'
            ? 'Đang hiển thị mọi process của máy. Dừng process không được quản lý cần xác nhận.'
            : 'Đang hiển thị process do portal khởi chạy.'}
          {updatedAt ? ` Cập nhật lúc ${updatedAt}.` : ''}
        </Typography.Text>
      </div>

      {data.data?.truncated ? (
        <Alert
          type="warning"
          showIcon
          title="Danh sách bị cắt bớt"
          description={`Chỉ hiển thị ${PROCESS_LIST_LIMIT} process đầu tiên. Dùng ô tìm kiếm để thu hẹp.`}
        />
      ) : null}

      {data.isPending ? (
        <LoadingState label="Đang tải danh sách process" />
      ) : data.isError && !data.data ? (
        <ErrorState
          title="Không tải được danh sách process"
          description={data.error.message}
          onRetry={() => void data.refetch()}
        />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            compact
            title="Không có process khớp bộ lọc"
            description="Thử đổi từ khóa hoặc trạng thái."
            action={
              <Button
                onClick={() => {
                  list.setSearch('');
                  list.setFilter('status', null);
                }}
              >
                Xóa bộ lọc
              </Button>
            }
          />
        ) : scope === 'portal' ? (
          <EmptyState
            compact
            title="Chưa có process nào do portal quản lý"
            description="Process xuất hiện ở đây khi bạn chạy một action. Chuyển sang “Tất cả process” để xem toàn bộ máy."
            action={
              <Button onClick={() => list.setFilter('scope', 'all')}>Xem tất cả process</Button>
            }
          />
        ) : (
          <EmptyState compact title="Không đọc được process nào" />
        )
      ) : (
        <>
          <ListView
            items={paged.items}
            getKey={(process) => process.pid}
            mode={list.mode}
            size={list.state.size}
            label="Danh sách process"
            columns={columns}
            tableWrapClassName="dwp-pp-table-wrap"
            renderRow={(process) => <ProcessSummary process={process} {...rowProps} />}
          />
          <ListPagination
            label="process"
            total={rows.length}
            page={paged.page}
            pageSize={list.state.pageSize}
            onPageChange={list.setPage}
            onPageSizeChange={list.setPageSize}
          />
        </>
      )}
      {data.isError && data.data ? (
        <Typography.Text type="danger" role="alert">
          Không làm mới được danh sách: {data.error.message}
        </Typography.Text>
      ) : null}

      {selectedPid !== null ? (
        <ProcessDetailDrawer
          pid={selectedPid}
          narrow={narrow}
          pollMs={pollMs}
          projectName={projectName}
          onClose={() => setSelectedPid(null)}
          onSelectPid={setSelectedPid}
          onStop={setStopTarget}
        />
      ) : null}
      {stopTarget ? (
        <StopProcessDialog
          key={stopTarget.pid}
          process={stopTarget}
          onClose={() => setStopTarget(null)}
          onStopped={() => setSelectedPid(null)}
        />
      ) : null}
    </div>
  );
}
