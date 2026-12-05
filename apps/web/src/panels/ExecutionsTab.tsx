import { Button, Typography } from 'antd';
import type { ExecutionDto } from '@dwp/contracts';
import { EmptyState, InlineError, LoadingState } from '../design-system';
import { errorText, useT } from '../i18n';
import { displayDuration, formatTimestamp } from '../screens/executions/execution-state';
import { executionPath } from '../screens/executions/ExecutionRow';
import { StopExecutionButton } from '../screens/executions/StopExecutionButton';
import { useStopExecution } from '../screens/projects/executions';
import { ExecutionStatus } from '../screens/projects/ExecutionStatus';
import { LinkButton } from './LinkButton';
import type { PanelExecutionsControls } from './usePanelExecutions';
import './panels.css';

type Props = {
  executions: PanelExecutionsControls;
  /** Shows the output of this execution (switches to the Output tab). */
  onShowOutput: (executionId: string) => void;
};

function Group({
  label,
  items,
  projectName,
  onShowOutput,
  onStop,
  stopping,
}: {
  label: string;
  items: ExecutionDto[];
  projectName: (id: string) => string;
  onShowOutput: (id: string) => void;
  onStop: (execution: ExecutionDto) => void;
  stopping: string | null;
}) {
  const { t } = useT();
  if (items.length === 0) return null;
  return (
    <div className="dwp-panel-group">
      <Typography.Text type="secondary" className="dwp-panel-group-label">
        {label} ({items.length})
      </Typography.Text>
      <ul className="dwp-panel-list" aria-label={label}>
        {items.map((execution) => {
          const active =
            execution.state === 'queued' ||
            execution.state === 'starting' ||
            execution.state === 'running';
          return (
            <li key={execution.id} className="dwp-panel-row">
              <div className="dwp-panel-row-main">
                <ExecutionStatus state={execution.state} />
                <LinkButton
                  to={executionPath(execution.id)}
                  type="link"
                  size="small"
                  className="dwp-panel-link"
                  aria-label={t('panel.exec.openAria', {
                    name: execution.actionName,
                    time: formatTimestamp(execution.startedAt ?? execution.queuedAt),
                  })}
                >
                  {execution.actionName}
                </LinkButton>
                <span className="dwp-panel-meta">{projectName(execution.projectId)}</span>
                <span className="dwp-panel-meta">{displayDuration(execution)}</span>
                {execution.exitCode !== null ? (
                  <span className="dwp-panel-meta">
                    {t('panel.exitCode', { code: execution.exitCode })}
                  </span>
                ) : null}
              </div>
              <div className="dwp-panel-row-actions">
                <Button
                  size="small"
                  onClick={() => onShowOutput(execution.id)}
                  aria-label={t('panel.exec.viewOutputAria', { name: execution.actionName })}
                >
                  {t('panel.output')}
                </Button>
                {active ? (
                  <StopExecutionButton
                    execution={execution}
                    size="small"
                    loading={stopping === execution.id}
                    ariaLabel={t('panel.exec.cancelAria', { name: execution.actionName })}
                    onStop={() => onStop(execution)}
                  >
                    {t('panel.exec.cancel')}
                  </StopExecutionButton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Compact list of what is running, queued and just finished, with Stop and "open" actions. */
export function ExecutionsTab({ executions, onShowOutput }: Props) {
  const { data, loading, error, historyError, projectName, retry } = executions;
  const stop = useStopExecution();
  const { t } = useT();

  if (error) {
    return (
      <InlineError
        title={t('panel.exec.queueError')}
        description={errorText(error)}
        onRetry={retry}
      />
    );
  }
  if (loading || !data) return <LoadingState label={t('panel.exec.loading')} />;
  if (data.running.length + data.queued.length + data.recent.length === 0) {
    return (
      <EmptyState
        compact
        title={t('panel.exec.empty.title')}
        description={t('panel.exec.empty.description')}
        action={
          <LinkButton to="/projects">{t('panel.open', { name: t('nav.projects') })}</LinkButton>
        }
      />
    );
  }

  const stopping = stop.isPending ? (stop.variables ?? null) : null;
  return (
    <div className="dwp-panel-scroll">
      <div className="dwp-panel-toolbar">
        <Typography.Text type="secondary" role="status">
          {t('panel.exec.counts', { running: data.running.length, queued: data.queued.length })}
        </Typography.Text>
        <span className="dwp-panel-spacer" />
        <LinkButton to="/executions" size="small">
          {t('panel.exec.openPage', { name: t('nav.executions') })}
        </LinkButton>
      </div>
      {stop.isError ? (
        <InlineError title={t('panel.exec.cancelError')} description={errorText(stop.error)} />
      ) : null}
      {historyError ? (
        <InlineError
          title={t('panel.exec.historyError')}
          description={errorText(historyError)}
          onRetry={retry}
        />
      ) : null}
      {data.running.length + data.queued.length === 0 ? (
        <Typography.Text type="secondary" className="dwp-panel-note">
          {t('panel.exec.none')}
        </Typography.Text>
      ) : null}
      <Group
        label={t('panel.group.running')}
        items={data.running}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
      <Group
        label={t('panel.group.queued')}
        items={data.queued}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
      <Group
        label={t('panel.group.recent')}
        items={data.recent}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
    </div>
  );
}
