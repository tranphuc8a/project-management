import {
  ArrowLeftOutlined,
  CodeOutlined,
  DownloadOutlined,
  RedoOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Button, Descriptions, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDetailDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { describeError, useT } from '../../i18n';
import {
  cancelExecution,
  executionKeys,
  executionLogUrl,
  getExecution,
  rerunExecution,
  runActionInTerminal,
} from '../../api/executions';
import { useFeature } from '../../api/features';
import { getProject, projectKeys } from '../../api/projects';
import { useRealtimeStatus } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import {
  describeCommand,
  formatDuration,
  formatTimestamp,
  isActiveState,
  isTerminalState,
  stateLabel,
} from './execution-state';
import { describeRunError } from '../environments/env-model';
import { errorDomainCode } from '../files/files-model';
import { executionPath } from './ExecutionRow';
import { OutputViewer } from './OutputViewer';
import { StopExecutionButton } from './StopExecutionButton';
import { useExecutionOutput } from './useExecutionOutput';
import './executions.css';
import '../projects/projects.css';

const POLL_DISCONNECTED_MS = 1000;
const POLL_CONNECTED_MS = 5000;

function Attempts({ execution }: { execution: ExecutionDetailDto }) {
  const { t } = useT();
  const attempts = execution.attempts ?? [];
  return (
    <section className="dwp-exec-panel" aria-labelledby="attempts-heading">
      <Typography.Title level={3} id="attempts-heading" className="dwp-exec-heading">
        {t('exec.detail.attemptsTitle', { n: attempts.length, max: execution.maxAttempts })}
      </Typography.Title>
      {attempts.length === 0 ? (
        <Typography.Text type="secondary">{t('exec.detail.attemptsNone')}</Typography.Text>
      ) : (
        <ul className="dwp-exec-list" aria-label={t('exec.detail.attemptsAria')}>
          {attempts.map((attempt) => (
            <li key={attempt.attempt} className="dwp-exec-row">
              <div className="dwp-exec-row-meta">
                <strong>{t('exec.detail.attemptN', { n: attempt.attempt })}</strong>
                <ExecutionStatus state={attempt.state} />
                <span>{t('exec.detail.exitShort', { code: attempt.exitCode ?? '—' })}</span>
                {attempt.signal ? (
                  <span>{t('exec.detail.signalShort', { signal: attempt.signal })}</span>
                ) : null}
              </div>
              <div className="dwp-exec-row-meta">
                <span>
                  {formatTimestamp(attempt.startedAt)} → {formatTimestamp(attempt.endedAt)}
                </span>
                <span>
                  {attempt.endedAt
                    ? formatDuration(attempt.endedAt - attempt.startedAt)
                    : t('exec.detail.running')}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Environment({ environment }: { environment: Record<string, string> }) {
  const { t, locale } = useT();
  const entries = Object.entries(environment ?? {}).sort(([left], [right]) =>
    left.localeCompare(right, locale === 'vi' ? 'vi' : 'en'),
  );
  return (
    <section className="dwp-exec-panel" aria-labelledby="env-heading">
      <Typography.Title level={3} id="env-heading" className="dwp-exec-heading">
        {t('exec.env.title', { n: entries.length })}
      </Typography.Title>
      <Typography.Text type="secondary">{t('exec.env.note', { mask: '***' })}</Typography.Text>
      {entries.length === 0 ? (
        <Typography.Text type="secondary">{t('exec.env.none')}</Typography.Text>
      ) : (
        <details>
          <summary>{t('exec.env.show', { n: entries.length })}</summary>
          <dl className="dwp-exec-env">
            {entries.map(([key, value]) => (
              <div key={key} style={{ display: 'contents' }}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

export function ExecutionDetailScreen({
  executionId,
  focusSeq = null,
}: {
  executionId: string;
  /** Output line to mark and scroll to (`?seq=`), e.g. the first error of a failed run. */
  focusSeq?: number | null;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const status = useRealtimeStatus();
  const pollMs = status === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;

  const query = useQuery({
    queryKey: executionKeys.detail(executionId),
    queryFn: () => getExecution(executionId),
    refetchInterval: (current) =>
      isActiveState(current.state.data?.state) && !current.state.error ? pollMs : false,
  });
  const execution = query.data;
  const active = isActiveState(execution?.state);

  const project = useQuery({
    queryKey: projectKeys.detail(execution?.projectId ?? ''),
    queryFn: () => getProject(execution?.projectId ?? ''),
    enabled: execution !== undefined,
    retry: false,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: executionKeys.detail(executionId) });
    void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
  };
  const { output, loading, error, reload } = useExecutionOutput(executionId, active, invalidate);

  const cancel = useMutation({
    mutationFn: () => cancelExecution(executionId),
    onSuccess: (updated) => {
      queryClient.setQueryData(executionKeys.detail(executionId), updated);
      invalidate();
    },
  });
  const rerun = useMutation({
    mutationFn: () => rerunExecution(executionId),
    onSuccess: (created) => {
      invalidate();
      navigateTo(executionPath(created.id));
    },
  });

  // A pipe execution can be started again in a pseudo-terminal (a tty one keeps its terminal on a plain rerun).
  const ttyFeature = useFeature('executions.tty');
  const rerunInTerminal = useMutation({
    mutationFn: (actionId: string) => runActionInTerminal(actionId),
    onSuccess: (created) => {
      invalidate();
      navigateTo(executionPath(created.id));
    },
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/executions')}
    >
      {t('exec.detail.back')}
    </Button>
  );

  if (query.isPending) return <LoadingState label={t('exec.detail.loading')} />;
  if (query.isError) {
    const missing = query.error instanceof ApiClientError && query.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState
            title={t('exec.detail.notFound')}
            description={t('exec.detail.notFoundDesc')}
          />
        ) : (
          <ErrorState
            title={t('exec.detail.loadError')}
            description={describeError(query.error).description}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    );
  }

  const data = query.data;
  const projectName = project.data?.name ?? data.projectId;
  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        {active ? (
          <StopExecutionButton
            execution={data}
            loading={cancel.isPending}
            onStop={() => cancel.mutate()}
          >
            {t('exec.detail.cancel')}
          </StopExecutionButton>
        ) : null}
        {isTerminalState(data.state) ? (
          <Button
            type="primary"
            icon={<RedoOutlined aria-hidden="true" />}
            loading={rerun.isPending}
            aria-describedby="rerun-note"
            onClick={() => rerun.mutate()}
          >
            {t('exec.detail.rerun')}
          </Button>
        ) : null}
        {isTerminalState(data.state) && ttyFeature.supported && data.tty !== true ? (
          <Button
            icon={<CodeOutlined aria-hidden="true" />}
            loading={rerunInTerminal.isPending}
            aria-describedby="rerun-tty-note"
            onClick={() => rerunInTerminal.mutate(data.actionId)}
          >
            {t('tty.rerun.label')}
          </Button>
        ) : null}
        <Button
          icon={<DownloadOutlined aria-hidden="true" />}
          href={executionLogUrl(data.id)}
          download
        >
          {t('exec.detail.downloadLog')}
        </Button>
      </div>

      {isTerminalState(data.state) ? (
        <Typography.Text type="secondary" id="rerun-note" className="dwp-exec-note">
          {t('exec.detail.rerunNote')}
        </Typography.Text>
      ) : null}
      {isTerminalState(data.state) && ttyFeature.supported && data.tty !== true ? (
        <span id="rerun-tty-note" className="dwp-visually-hidden">
          {t('tty.rerun.note')}
        </span>
      ) : null}
      {rerunInTerminal.isError ? (
        <InlineError
          title={t('tty.rerun.failed')}
          description={
            errorDomainCode(rerunInTerminal.error) === 'TTY_UNAVAILABLE'
              ? t('tty.run.unavailable')
              : describeRunError(rerunInTerminal.error)
          }
        />
      ) : null}
      {cancel.isError ? (
        <InlineError
          title={t('exec.detail.cancelFailed')}
          description={describeError(cancel.error).description}
        />
      ) : null}
      {rerun.isError ? (
        <InlineError
          title={t('exec.detail.rerunFailed')}
          description={describeRunError(rerun.error)}
        />
      ) : null}

      <section className="dwp-exec-panel" aria-labelledby="execution-title">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="execution-title" className="dwp-exec-heading">
            {data.actionName}
          </Typography.Title>
          <ExecutionStatus state={data.state} />
          {/* Screen readers hear state changes and the end of the run without a reload. */}
          <span className="dwp-visually-hidden" role="status">
            {isTerminalState(data.state)
              ? data.exitCode !== null
                ? t('exec.detail.srDoneCode', {
                    state: stateLabel(data.state),
                    code: data.exitCode,
                  })
                : t('exec.detail.srDone', { state: stateLabel(data.state) })
              : t('exec.detail.srState', { state: stateLabel(data.state) })}
          </span>
        </div>
        <Descriptions
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            {
              key: 'project',
              label: t('exec.detail.fProject'),
              children: project.isSuccess ? (
                <Button
                  type="link"
                  className="dwp-exec-link"
                  onClick={() => navigateTo(`/projects/${encodeURIComponent(data.projectId)}`)}
                >
                  {projectName}
                </Button>
              ) : (
                projectName
              ),
            },
            {
              key: 'attempt',
              label: t('exec.detail.fAttempt'),
              children: `${data.attempt}/${data.maxAttempts}`,
            },
            { key: 'exit', label: t('exec.detail.fExit'), children: data.exitCode ?? '—' },
            { key: 'signal', label: t('exec.detail.fSignal'), children: data.signal ?? '—' },
            {
              key: 'timeout',
              label: t('exec.detail.fTimeout'),
              children: data.timeoutMs
                ? formatDuration(data.timeoutMs)
                : t('exec.detail.unlimited'),
            },
            {
              key: 'queued',
              label: t('exec.detail.fQueued'),
              children: formatTimestamp(data.queuedAt),
            },
            {
              key: 'started',
              label: t('exec.detail.fStarted'),
              children: formatTimestamp(data.startedAt),
            },
            {
              key: 'ended',
              label: t('exec.detail.fEnded'),
              children: formatTimestamp(data.endedAt),
            },
            {
              key: 'duration',
              label: t('exec.detail.fDuration'),
              children: formatDuration(data.durationMs),
            },
            {
              key: 'rerun',
              label: t('exec.detail.fRerunOf'),
              children: data.rerunOf ? (
                <Button
                  type="link"
                  className="dwp-exec-link"
                  onClick={() => navigateTo(executionPath(data.rerunOf as string))}
                >
                  {data.rerunOf}
                </Button>
              ) : (
                '—'
              ),
            },
            { key: 'id', label: t('exec.detail.fId'), children: <code>{data.id}</code> },
          ]}
        />
      </section>

      <section className="dwp-exec-panel" aria-labelledby="command-heading">
        <Typography.Title level={3} id="command-heading" className="dwp-exec-heading">
          {t('exec.cmd.title')}{' '}
          {data.command.useShell ? (
            <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-tag-caution">
              {t('exec.cmd.shell')}
            </Tag>
          ) : null}
        </Typography.Title>
        <pre
          className="dwp-exec-command"
          role="region"
          tabIndex={0}
          aria-label={t('exec.cmd.aria')}
        >
          {describeCommand(data.command)}
        </pre>
        <Typography.Text type="secondary">
          {t('exec.cmd.cwd')} <code>{data.command.cwd}</code>
          {' · '}
          {data.command.useShell ? t('exec.cmd.viaShell') : t('exec.cmd.noShell')}
        </Typography.Text>
      </section>

      <Attempts execution={data} />

      <section className="dwp-exec-panel" aria-labelledby="output-heading">
        <Typography.Title level={3} id="output-heading" className="dwp-exec-heading">
          {t('exec.output.log')}
        </Typography.Title>
        <OutputViewer
          output={output}
          loading={loading}
          error={error}
          onRetry={reload}
          live={active}
          logUrl={executionLogUrl(data.id)}
          executionId={data.id}
          interactive={data}
          focusSeq={focusSeq}
          focusLabel={
            data.state === 'failed' || data.state === 'timed_out'
              ? t('exec.output.firstError')
              : t('exec.output.focusDefault')
          }
        />
      </section>

      <Environment environment={data.environment} />
    </div>
  );
}
