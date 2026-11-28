import { useMemo } from 'react';
import { ExportOutlined, SyncOutlined } from '@ant-design/icons';
import { Select, Switch, Tooltip } from 'antd';
import type { ExecutionDto } from '@dwp/contracts';
import { executionLogUrl } from '../api/executions';
import { EmptyState, InlineError, LoadingState } from '../design-system';
import { isActiveState, stateLabel } from '../screens/executions/execution-state';
import { executionPath } from '../screens/executions/ExecutionRow';
import { OutputViewer } from '../screens/executions/OutputViewer';
import { StopExecutionButton } from '../screens/executions/StopExecutionButton';
import { useExecutionOutput } from '../screens/executions/useExecutionOutput';
import { useStopExecution } from '../screens/projects/executions';
import { LinkButton } from './LinkButton';
import { resolveSelection } from './panel-model';
import type { PanelExecutionsControls } from './usePanelExecutions';
import './panels.css';

type Props = {
  executions: PanelExecutionsControls;
  followId: string | null;
  onSelect: (executionId: string) => void;
  autoFollow: boolean;
  onAutoFollowChange: (value: boolean) => void;
};

function optionLabel(execution: ExecutionDto, projectName: string): string {
  return `${execution.actionName} · ${projectName} · ${stateLabel(execution.state)}`;
}

/**
 * Live output of one execution (the one that started last by default), using the same viewer and
 * hook as the execution page. Only mounted while this tab is visible, so nothing is polled
 * otherwise.
 */
export function OutputTab({
  executions,
  followId,
  onSelect,
  autoFollow,
  onAutoFollowChange,
}: Props) {
  const { data, loading, error, historyError, projectName, refresh, retry } = executions;
  const selected = resolveSelection(data, followId);
  const active = isActiveState(selected?.state);
  const stop = useStopExecution();
  const {
    output,
    loading: outputLoading,
    error: outputError,
    reload,
  } = useExecutionOutput(selected?.id, active, refresh);

  const options = useMemo(() => {
    if (!data) return [];
    const group = (label: string, list: ExecutionDto[]) => ({
      label,
      options: list.map((execution) => ({
        value: execution.id,
        label: optionLabel(execution, projectName(execution.projectId)),
      })),
    });
    return [
      group('Đang chạy', data.running),
      group('Hàng đợi', data.queued),
      group('Vừa xong', data.recent),
    ].filter((entry) => entry.options.length > 0);
  }, [data, projectName]);

  if (error) {
    return (
      <InlineError
        title="Không tải được danh sách execution"
        description={error.message}
        onRetry={retry}
      />
    );
  }
  if (loading || !data) return <LoadingState label="Đang tải execution" />;
  if (!selected) {
    return (
      <EmptyState
        compact
        title="Chưa có execution nào"
        description="Chạy một action từ trang chi tiết project; output hiện ở đây ngay khi nó bắt đầu."
        action={<LinkButton to="/projects">Mở Projects</LinkButton>}
      />
    );
  }

  const picker = (
    <>
      <Select
        size="small"
        className="dwp-panel-select"
        aria-label="Chọn execution để xem output"
        value={selected.id}
        options={options}
        onChange={(value: string) => onSelect(value)}
        popupMatchSelectWidth={false}
      />
      <Tooltip title="Tự chuyển sang execution mới">
        <span className="dwp-panel-follow">
          <SyncOutlined aria-hidden="true" />
          <Switch
            size="small"
            checked={autoFollow}
            aria-label="Tự chuyển sang execution mới"
            onChange={onAutoFollowChange}
          />
        </span>
      </Tooltip>
    </>
  );
  const actions = (
    <>
      <LinkButton
        to={executionPath(selected.id)}
        size="small"
        icon={<ExportOutlined aria-hidden="true" />}
        title="Mở trang chi tiết execution"
        aria-label={`Mở chi tiết execution ${selected.actionName}`}
      />
      {active ? (
        <StopExecutionButton
          execution={selected}
          size="small"
          loading={stop.isPending}
          ariaLabel={`Dừng ${selected.actionName}`}
          onStop={() => stop.mutate(selected.id)}
        >
          Dừng
        </StopExecutionButton>
      ) : null}
    </>
  );

  // One thin row (picker, follow switch, channel filter, pause, open, stop) and a log that takes
  // all the rest: the log is the only scroll area of this tab.
  return (
    <div className="dwp-panel-output">
      {stop.isError ? (
        <InlineError title="Không dừng được execution" description={stop.error.message} />
      ) : null}
      {historyError ? (
        <InlineError
          title="Không tải được các execution gần đây"
          description={historyError.message}
          onRetry={retry}
        />
      ) : null}
      <div className="dwp-panel-output-log">
        <OutputViewer
          compact
          toolbarStart={picker}
          toolbarEnd={actions}
          output={output}
          loading={outputLoading}
          error={outputError}
          onRetry={reload}
          live={active}
          logUrl={executionLogUrl(selected.id)}
        />
      </div>
    </div>
  );
}
