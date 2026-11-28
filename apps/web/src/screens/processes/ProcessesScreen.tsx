import { useCallback, useMemo, useState } from 'react';
import { BorderOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Input,
  Radio,
  Switch,
  Table,
  Typography,
  type TableColumnsType,
} from 'antd';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProcessDto, ProcessScope } from '@dwp/contracts';
import { listProcesses, processKeys } from '../../api/processes';
import { listProjects, projectKeys } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState, VisuallyHidden } from '../../design-system';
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

function ProcessTable({ rows, projectName, onOpen, onStop }: ListProps) {
  const columns: TableColumnsType<ProcessDto> = [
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
  return (
    <div className="dwp-pp-table-wrap">
      <Table
        size="small"
        tableLayout="fixed"
        rowKey="pid"
        pagination={false}
        columns={columns}
        dataSource={rows}
        aria-label="Danh sách process"
      />
    </div>
  );
}

function ProcessCards({ rows, projectName, onOpen, onStop }: ListProps) {
  return (
    <ul className="dwp-project-cards" aria-label="Danh sách process">
      {rows.map((process) => (
        <li key={process.pid} className="dwp-project-card">
          <ProcessIdentity process={process} onOpen={() => onOpen(process)} />
          <div className="dwp-project-card-meta">
            <StatusCell process={process} />
          </div>
          <div className="dwp-pp-meta">
            <Resources process={process} />
            <Relation process={process} projectName={projectName} />
          </div>
          <RowActions
            process={process}
            onOpen={() => onOpen(process)}
            onStop={() => onStop(process)}
          />
        </li>
      ))}
    </ul>
  );
}

/** Processes the portal manages, plus (on request) every process of the machine. */
export function ProcessesScreen({ initialPid }: { initialPid?: number | undefined }) {
  const queryClient = useQueryClient();
  const narrow = useNarrowViewport();
  const [scope, setScope] = useState<ProcessScope>('portal');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [auto, setAuto] = useState(true);
  const [selectedPid, setSelectedPid] = useState<number | null>(initialPid ?? null);
  const [stopTarget, setStopTarget] = useState<ProcessDto | null>(null);
  const pollMs = auto ? PROCESS_POLL_MS : false;

  const list = useQuery({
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
      (list.data?.processes ?? []).filter((item) => matchesProcessQuery(item, search, projectName)),
    [list.data, search, projectName],
  );
  const counts = useMemo(() => countByStatus(matching), [matching]);
  const rows = useMemo(
    () => arrangeProcesses(filterByStatus(matching, status)),
    [matching, status],
  );
  const filtered = search.trim() !== '' || status !== 'all';

  const refresh = () => void queryClient.invalidateQueries({ queryKey: processKeys.all });
  const updatedAt = list.dataUpdatedAt
    ? new Date(list.dataUpdatedAt).toLocaleTimeString('vi-VN', { hour12: false })
    : null;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-projects-toolbar" role="search" aria-label="Tìm và lọc process">
        <Input.Search
          allowClear
          className="dwp-projects-search"
          placeholder="Tìm theo pid, tên, lệnh, user, project…"
          aria-label="Tìm process"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div role="group" aria-label="Phạm vi process">
          <Radio.Group
            optionType="button"
            value={scope}
            onChange={(event) => {
              setScope(event.target.value as ProcessScope);
              setStatus('all');
            }}
            options={[
              { value: 'portal', label: 'Của portal' },
              { value: 'all', label: 'Tất cả process' },
            ]}
          />
        </div>
        <span className="dwp-projects-toolbar-spacer" />
        <label className="dwp-pp-switch">
          <Switch size="small" checked={auto} onChange={setAuto} />
          <span>Tự động làm mới (5 giây)</span>
        </label>
        <Button
          icon={<ReloadOutlined aria-hidden="true" />}
          loading={list.isFetching && !list.isPending}
          onClick={refresh}
        >
          Làm mới
        </Button>
      </div>

      <div className="dwp-pp-filter-group" role="group" aria-label="Lọc theo trạng thái process">
        <Radio.Group
          size="small"
          optionType="button"
          value={status}
          onChange={(event) => setStatus(event.target.value as StatusFilter)}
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

      {list.data?.truncated ? (
        <Alert
          type="warning"
          showIcon
          title="Danh sách bị cắt bớt"
          description={`Chỉ hiển thị ${PROCESS_LIST_LIMIT} process đầu tiên. Dùng ô tìm kiếm để thu hẹp.`}
        />
      ) : null}

      {list.isPending ? (
        <LoadingState label="Đang tải danh sách process" />
      ) : list.isError && !list.data ? (
        <ErrorState
          title="Không tải được danh sách process"
          description={list.error.message}
          onRetry={() => void list.refetch()}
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
                  setSearch('');
                  setStatus('all');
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
            action={<Button onClick={() => setScope('all')}>Xem tất cả process</Button>}
          />
        ) : (
          <EmptyState compact title="Không đọc được process nào" />
        )
      ) : narrow ? (
        <ProcessCards
          rows={rows}
          projectName={projectName}
          onOpen={(item) => setSelectedPid(item.pid)}
          onStop={setStopTarget}
        />
      ) : (
        <ProcessTable
          rows={rows}
          projectName={projectName}
          onOpen={(item) => setSelectedPid(item.pid)}
          onStop={setStopTarget}
        />
      )}
      {list.isError && list.data ? (
        <Typography.Text type="danger" role="alert">
          Không làm mới được danh sách: {list.error.message}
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
