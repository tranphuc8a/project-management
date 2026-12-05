import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  BranchesOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
} from '@ant-design/icons';
import { Alert, App as AntdApp, Button, Descriptions, Modal, Radio, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto } from '@dwp/contracts';
import { deleteProjectRecord, getProject, listActions, projectKeys } from '../../api/projects';
import { ApiClientError } from '../../api/client';
import { executionKeys, executionLogUrl, type ActionDto } from '../../api/executions';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { describeError, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { ActionsPanel } from '../actions/ActionsPanel';
import { isActiveState, isTerminalState, stateLabel } from '../executions/execution-state';
import { OutputViewer } from '../executions/OutputViewer';
import { StopExecutionButton } from '../executions/StopExecutionButton';
import { useExecutionOutput } from '../executions/useExecutionOutput';
import {
  useExecutionState,
  useProjectActiveExecutions,
  useProjectExecution,
  useStopExecution,
  type ProjectExecutionControls,
} from './executions';
import { executionChoices, resolveSelectedId, type ExecutionChoice } from './project-executions';
import { ExecutionStatus } from './ExecutionStatus';
import { DuplicateProjectModal } from './DuplicateProjectModal';
import { ProjectEditDrawer } from './ProjectEditDrawer';
import { ProjectModulesPanel } from './ProjectModulesPanel';
import './projects.css';

function ExecutionPanel({
  controls,
  actions,
  active,
  framework,
}: {
  controls: ProjectExecutionControls;
  actions: ActionDto[];
  active: readonly ExecutionDto[];
  framework: string | null;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<ExecutionChoice | undefined>();
  const trackedId = controls.tracked?.executionId;
  const trackedAction = actions.find((action) => action.id === controls.tracked?.actionId);
  // A run started from this screen takes over the panel.
  useEffect(() => setPicked(undefined), [trackedId]);
  const pickedState = useExecutionState(picked?.id).execution?.state;

  const choices = useMemo(
    () =>
      executionChoices(
        active,
        trackedId && controls.execution
          ? {
              id: trackedId,
              actionName: trackedAction?.name ?? controls.execution.actionName,
              state: controls.execution.state,
            }
          : undefined,
        picked && { ...picked, state: pickedState ?? picked.state },
      ),
    [active, trackedId, trackedAction, controls.execution, picked, pickedState],
  );
  const executionId = resolveSelectedId(choices, picked?.id, trackedId);
  const { execution: selected, lost } = useExecutionState(executionId);
  const execution = lost ? undefined : selected;
  const live = isActiveState(execution?.state);
  const stop = useStopExecution();
  const { output, loading, error, reload } = useExecutionOutput(executionId, live, () => {
    if (executionId) {
      void queryClient.invalidateQueries({ queryKey: executionKeys.state(executionId) });
    }
  });

  return (
    <section className="dwp-project-panel" aria-labelledby="execution-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="execution-heading" className="dwp-project-section-title">
          {t('projects.detail.exec')}
        </Typography.Title>
        {execution ? <ExecutionStatus state={execution.state} /> : null}
        {execution ? (
          <Typography.Text type="secondary">{execution.actionName}</Typography.Text>
        ) : null}
        {execution && live ? (
          <StopExecutionButton
            execution={execution}
            loading={stop.isPending}
            onStop={() => stop.mutate(execution.id)}
          >
            {t('projects.btn.stop')}
          </StopExecutionButton>
        ) : null}
        <span className="dwp-projects-toolbar-spacer" />
        {execution ? (
          <Button
            type="link"
            onClick={() => navigateTo(`/executions/${encodeURIComponent(execution.id)}`)}
          >
            {t('projects.detail.history')}
          </Button>
        ) : null}
      </div>
      {choices.length > 1 ? (
        <div className="dwp-project-form-row">
          <Typography.Text id="execution-choice-label">
            {t('projects.detail.viewing')}
          </Typography.Text>
          <div role="group" aria-labelledby="execution-choice-label">
            <Radio.Group
              size="small"
              optionType="button"
              value={executionId}
              onChange={(event) =>
                setPicked(choices.find((choice) => choice.id === event.target.value))
              }
              options={choices.map((choice) => ({
                value: choice.id,
                label: `${choice.actionName} · ${stateLabel(choice.state)}`,
              }))}
            />
          </div>
        </div>
      ) : null}
      {stop.isError ? (
        <InlineError
          title={t('projects.detail.stopFailed')}
          description={describeError(stop.error).description}
        />
      ) : null}
      {lost ? (
        <InlineError
          title={t('projects.detail.lostTitle')}
          description={t('projects.detail.lostDesc')}
        />
      ) : null}
      {execution ? (
        <>
          {isTerminalState(execution.state) ? (
            <Typography.Text type="secondary" role="status">
              {t('projects.detail.finished', { state: stateLabel(execution.state) })}
              {execution.exitCode !== null
                ? t('projects.detail.exitCode', { code: execution.exitCode })
                : ''}
              {execution.signal ? t('projects.detail.signal', { signal: execution.signal }) : ''}
              {t('projects.detail.finishedTail')}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary" role="status">
              {execution.state === 'queued'
                ? t('projects.detail.queued')
                : t('projects.detail.runningLive')}
            </Typography.Text>
          )}
          <OutputViewer
            output={output}
            loading={loading}
            error={error}
            onRetry={reload}
            live={live}
            logUrl={executionLogUrl(execution.id)}
            executionId={execution.id}
            interactive={execution}
            framework={framework}
            configuredPort={
              actions.find((action) => action.id === execution.actionId)?.port ?? null
            }
          />
        </>
      ) : lost ? null : (
        <Typography.Text type="secondary">{t('projects.detail.noRun')}</Typography.Text>
      )}
    </section>
  );
}

function ActionsAndExecution({
  projectId,
  workingDirectory,
  framework,
  controls,
  actions,
  active,
}: {
  projectId: string;
  workingDirectory: string;
  framework: string | null;
  controls: ProjectExecutionControls;
  actions: ActionDto[];
  active: ReturnType<typeof useProjectActiveExecutions>;
}) {
  return (
    <>
      <ActionsPanel
        projectId={projectId}
        projectWorkingDirectory={workingDirectory}
        controls={controls}
        actions={actions}
        activeByAction={active.byAction}
      />
      <ExecutionPanel
        controls={controls}
        actions={actions}
        active={active.executions}
        framework={framework}
      />
    </>
  );
}

export function ProjectDetailScreen({
  projectId,
  startEditing = false,
}: {
  projectId: string;
  /** Opens the edit panel on arrival (`/projects/:id?edit=1`, from the list menu). */
  startEditing?: boolean;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(startEditing);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  // Owned here so the delete confirmation can see a running execution.
  const controls = useProjectExecution(projectId);
  const active = useProjectActiveExecutions(projectId);
  // Any queued/running execution of the project (not only the last one started here) blocks it.
  const anyRunning = controls.running || active.executions.length > 0;

  const project = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId),
  });
  const actions = useQuery({
    queryKey: projectKeys.actions(projectId),
    queryFn: () => listActions(projectId),
    enabled: project.isSuccess,
  });

  const remove = useMutation({
    mutationFn: () => deleteProjectRecord(projectId),
    onSuccess: async () => {
      setConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(t('projects.detail.deleted'));
      navigateTo('/projects');
    },
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/projects')}
    >
      {t('projects.btn.back')}
    </Button>
  );

  if (project.isPending) return <LoadingState label={t('projects.detail.loading')} />;
  if (project.isError) {
    const missing = project.error instanceof ApiClientError && project.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState
            title={t('projects.detail.notFound')}
            description={t('projects.detail.notFoundHint')}
          />
        ) : (
          <ErrorState
            title={t('projects.detail.loadError')}
            description={describeError(project.error).description}
            onRetry={() => void project.refetch()}
          />
        )}
      </div>
    );
  }

  const data = project.data;
  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<BranchesOutlined aria-hidden="true" />}
          onClick={() => navigateTo(`/repositories?project=${encodeURIComponent(data.id)}`)}
        >
          {t('projects.detail.openRepo')}
        </Button>
        <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setEditOpen(true)}>
          {t('projects.menu.edit')}
        </Button>
        <Button icon={<CopyOutlined aria-hidden="true" />} onClick={() => setDuplicateOpen(true)}>
          {t('projects.detail.duplicate')}
        </Button>
        <Button
          danger
          icon={<DeleteOutlined aria-hidden="true" />}
          onClick={() => setConfirmOpen(true)}
        >
          {t('projects.detail.delete')}
        </Button>
      </div>

      <section className="dwp-project-panel" aria-labelledby="project-heading">
        <Typography.Title level={2} id="project-heading" className="dwp-project-section-title">
          {data.name}
        </Typography.Title>
        <Descriptions
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            {
              key: 'description',
              label: t('projects.label.description'),
              children: data.description || '—',
            },
            { key: 'type', label: t('projects.label.type'), children: data.projectType ?? '—' },
            { key: 'path', label: t('projects.label.path'), children: <code>{data.path}</code> },
            {
              key: 'cwd',
              label: t('projects.label.cwd'),
              children: <code>{data.workingDirectory}</code>,
            },
            {
              key: 'language',
              label: t('projects.label.language'),
              children: data.language ?? '—',
            },
            {
              key: 'framework',
              label: t('projects.label.framework'),
              children: data.framework ?? '—',
            },
            { key: 'port', label: t('projects.label.port'), children: data.defaultPort ?? '—' },
            {
              key: 'tags',
              label: t('projects.label.tags'),
              children: data.tags.length ? data.tags.map((tag) => <Tag key={tag}>{tag}</Tag>) : '—',
            },
          ]}
        />
      </section>

      <ProjectModulesPanel project={data} />

      {actions.isPending ? (
        <LoadingState label={t('projects.detail.actionsLoading')} />
      ) : actions.isError ? (
        <InlineError
          title={t('projects.detail.actionsError')}
          description={describeError(actions.error).description}
          onRetry={() => void actions.refetch()}
        />
      ) : (
        <ActionsAndExecution
          projectId={projectId}
          workingDirectory={data.workingDirectory}
          framework={data.framework}
          controls={controls}
          actions={actions.data}
          active={active}
        />
      )}

      <ProjectEditDrawer project={data} open={editOpen} onClose={() => setEditOpen(false)} />
      {duplicateOpen ? (
        <DuplicateProjectModal project={data} onClose={() => setDuplicateOpen(false)} />
      ) : null}

      <Modal
        open={confirmOpen}
        title={t('projects.detail.delTitle')}
        okText={t('projects.detail.delOk')}
        cancelText={t('projects.btn.cancel')}
        okButtonProps={{ danger: true, loading: remove.isPending, disabled: anyRunning }}
        onOk={() => remove.mutate()}
        onCancel={() => {
          setConfirmOpen(false);
          remove.reset();
        }}
      >
        <Typography.Paragraph>
          {t('projects.detail.delBody1')}
          <strong>{data.name}</strong>
          {t('projects.detail.delBody2')}
        </Typography.Paragraph>
        <Typography.Paragraph>
          {t('projects.detail.delFiles1')}
          <code>{data.path}</code> <strong>{t('projects.detail.delFiles2')}</strong>
          {t('projects.detail.delFiles3')}
        </Typography.Paragraph>
        {anyRunning ? (
          <Alert
            type="warning"
            showIcon
            title={t('projects.detail.runningTitle')}
            description={t('projects.detail.runningDesc')}
          />
        ) : null}
        {remove.isError ? (
          <InlineError
            title={t('projects.detail.delFailed')}
            description={describeError(remove.error).description}
          />
        ) : null}
      </Modal>
    </div>
  );
}
