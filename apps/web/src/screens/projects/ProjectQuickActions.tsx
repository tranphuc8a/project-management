import { CaretRightOutlined, ToolOutlined, BorderOutlined } from '@ant-design/icons';
import { Button, Space, Typography } from 'antd';
import type { ProjectActionSummaryDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { usePortPreflight } from '../actions/PortPreflight';
import { describeRunError } from '../environments/env-model';
import { useProjectExecution } from './executions';
import { ExecutionStatus } from './ExecutionStatus';

/** Summaries may carry the action's `port`; when present the run is preceded by a port preflight. */
type QuickAction = ProjectActionSummaryDto & { port?: number | null };

type Props = {
  projectId: string;
  projectName: string;
  actions: QuickAction[];
  /** Small density: the buttons keep their accessible names but show only the icon. */
  iconOnly?: boolean;
};

/** One-click Build/Run/Stop for the listing; Stop replaces the start buttons while running. */
export function ProjectQuickActions({ projectId, projectName, actions, iconOnly = false }: Props) {
  const { t } = useT();
  const controls = useProjectExecution(projectId);
  const preflight = usePortPreflight(projectId, controls.start);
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
          aria-label={t('projects.quick.stopAria', { name: projectName })}
          {...(iconOnly ? { title: 'Stop' } : {})}
        >
          {iconOnly ? null : 'Stop'}
        </Button>
        {controls.error ? (
          <Typography.Text type="danger" role="alert">
            {describeRunError(controls.error)}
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
        aria-label={t('projects.quick.noActionsAria', { name: projectName })}
      >
        {t('projects.quick.noActions')}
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
          loading={controls.starting || preflight.checking}
          onClick={() => preflight.requestRun(build)}
          aria-label={`Build ${projectName}`}
          {...(iconOnly ? { title: 'Build' } : {})}
        >
          {iconOnly ? null : 'Build'}
        </Button>
      ) : null}
      {run ? (
        <Button
          size="small"
          type="primary"
          icon={<CaretRightOutlined aria-hidden="true" />}
          loading={controls.starting || preflight.checking}
          onClick={() => preflight.requestRun(run)}
          aria-label={`Run ${projectName}`}
          {...(iconOnly ? { title: 'Run' } : {})}
        >
          {iconOnly ? null : 'Run'}
        </Button>
      ) : null}
      {controls.error ? (
        <Typography.Text type="danger" role="alert">
          {describeRunError(controls.error)}
        </Typography.Text>
      ) : null}
      {preflight.dialog}
    </Space>
  );
}
