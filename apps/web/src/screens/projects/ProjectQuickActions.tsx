import { CaretRightOutlined, ToolOutlined, BorderOutlined } from '@ant-design/icons';
import { Button, Space, Typography } from 'antd';
import type { ProjectActionSummaryDto } from '@dwp/contracts';
import { navigateTo } from '../../shell/navigation';
import { useProjectExecution } from './executions';
import { ExecutionStatus } from './ExecutionStatus';

type Props = {
  projectId: string;
  projectName: string;
  actions: ProjectActionSummaryDto[];
};

/** One-click Build/Run/Stop for the listing; Stop replaces the start buttons while running. */
export function ProjectQuickActions({ projectId, projectName, actions }: Props) {
  const controls = useProjectExecution(projectId);
  const build = actions.find((action) => action.category === 'build');
  const run = actions.find((action) => action.category === 'run');

  if (controls.running) {
    return (
      <Space size="small" wrap>
        <ExecutionStatus state={controls.execution?.state} />
        <Button
          danger
          size="small"
          icon={<BorderOutlined aria-hidden="true" />}
          loading={controls.stopping}
          onClick={controls.stop}
          aria-label={`Dừng ${projectName}`}
        >
          Stop
        </Button>
        {controls.error ? (
          <Typography.Text type="danger" role="alert">
            {controls.error.message}
          </Typography.Text>
        ) : null}
      </Space>
    );
  }

  if (!build && !run) {
    return (
      <Button
        type="link"
        size="small"
        onClick={() => navigateTo(`/projects/${encodeURIComponent(projectId)}`)}
        aria-label={`Chưa có action cho ${projectName}, mở chi tiết`}
      >
        Chưa có action
      </Button>
    );
  }

  return (
    <Space size="small" wrap>
      {controls.execution && !controls.lost ? (
        <ExecutionStatus state={controls.execution.state} />
      ) : null}
      {build ? (
        <Button
          size="small"
          icon={<ToolOutlined aria-hidden="true" />}
          loading={controls.starting}
          onClick={() => controls.start(build.id)}
          aria-label={`Build ${projectName}`}
        >
          Build
        </Button>
      ) : null}
      {run ? (
        <Button
          size="small"
          type="primary"
          icon={<CaretRightOutlined aria-hidden="true" />}
          loading={controls.starting}
          onClick={() => controls.start(run.id)}
          aria-label={`Run ${projectName}`}
        >
          Run
        </Button>
      ) : null}
      {controls.error ? (
        <Typography.Text type="danger" role="alert">
          {controls.error.message}
        </Typography.Text>
      ) : null}
    </Space>
  );
}
