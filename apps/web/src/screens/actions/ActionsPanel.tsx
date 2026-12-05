import { useState } from 'react';
import {
  CaretRightOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  PlusOutlined,
  WarningFilled,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Checkbox,
  Modal,
  Radio,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, RunActionRequest } from '@dwp/contracts';
import { deleteAction, executionKeys, type ActionDto } from '../../api/executions';
import { useFeature } from '../../api/features';
import { projectKeys } from '../../api/projects';
import { EmptyState, InlineError, TruncatedText } from '../../design-system';
import { describeError, useT } from '../../i18n';
import type { ProjectExecutionControls } from '../projects/executions';
import { runBlockReason } from '../projects/project-executions';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { describeCommand, formatDuration, stateLabel } from '../executions/execution-state';
import { describeRunError } from '../environments/env-model';
import { errorDomainCode } from '../files/files-model';
import { isWindowsClient } from '../executions/tty-model';
import { EnvPreview } from '../environments/EnvPreview';
import { ActionFormModal } from './ActionFormModal';
import { usePortPreflight } from './PortPreflight';
import '../projects/projects.css';
import '../executions/executions.css';

export type RunMode = 'concurrent' | 'sequential';

/** Sequential runs started from the UI share one group so they execute one at a time. */
export const SEQUENTIAL_GROUP_KEY = 'ui-sequential';

export function runRequestFor(mode: RunMode, tty = false): RunActionRequest {
  const request: RunActionRequest =
    mode === 'sequential'
      ? { mode: 'sequential', groupKey: SEQUENTIAL_GROUP_KEY }
      : { mode: 'concurrent' };
  return tty ? { ...request, tty: true } : request;
}

type Props = {
  projectId: string;
  projectWorkingDirectory: string;
  actions: ActionDto[];
  controls: ProjectExecutionControls;
  /** The queued/starting/running execution of each action (at most one per action). */
  activeByAction: ReadonlyMap<string, ExecutionDto>;
};

/** Resolved, masked environment of one action: what it would receive and what is missing. */
function ActionEnvPreviewModal({ action, onClose }: { action: ActionDto; onClose: () => void }) {
  const { t } = useT();
  return (
    <Modal
      open
      title={t('actions.panel.envTitle', { name: action.name })}
      width={760}
      footer={<Button onClick={onClose}>{t('actions.panel.close')}</Button>}
      onCancel={onClose}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      <EnvPreview actionId={action.id} actionLabel={action.name} />
    </Modal>
  );
}

function DeleteActionModal({
  action,
  projectId,
  activeExecution,
  onClose,
}: {
  action: ActionDto;
  projectId: string;
  activeExecution: ExecutionDto | undefined;
  onClose: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deleteAction(action.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      await queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void message.success(t('actions.panel.deleted', { name: action.name }));
      onClose();
    },
  });
  return (
    <Modal
      open
      title={t('actions.panel.delTitle', { name: action.name })}
      okText={t('actions.panel.delOk')}
      cancelText={t('projects.btn.cancel')}
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        {t('actions.panel.delBody1')}
        <strong>{action.name}</strong>
        {t('actions.panel.delBody2')}
        <code>{describeCommand(action)}</code>
        {t('actions.panel.delBody3')}
      </Typography.Paragraph>
      <Typography.Paragraph>
        {t('actions.panel.delHistory1')}
        <strong>{t('actions.panel.delHistory2')}</strong>
        {t('actions.panel.delHistory3')}
      </Typography.Paragraph>
      {activeExecution ? (
        <Alert
          type="warning"
          showIcon
          title={t('actions.panel.activeTitle')}
          description={t('actions.panel.activeDesc', { state: stateLabel(activeExecution.state) })}
        />
      ) : null}
      {remove.isError ? (
        <InlineError
          title={t('actions.panel.delFailed')}
          description={describeError(remove.error).description}
        />
      ) : null}
    </Modal>
  );
}

/** Action configuration (list, create, edit, delete) plus Run with a concurrent/sequential mode. */
export function ActionsPanel({
  projectId,
  projectWorkingDirectory,
  actions,
  controls,
  activeByAction,
}: Props) {
  const { t } = useT();
  const [mode, setMode] = useState<RunMode>('concurrent');
  // "Run in Terminal" is offered only when the server announces `executions.tty`.
  const ttyFeature = useFeature('executions.tty');
  const [inTerminal, setInTerminal] = useState(false);
  const ttyRun = ttyFeature.supported && inTerminal;
  const [editing, setEditing] = useState<ActionDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ActionDto | null>(null);
  const [previewing, setPreviewing] = useState<ActionDto | null>(null);
  const preflight = usePortPreflight(projectId, controls.start);

  return (
    <section className="dwp-project-panel" aria-labelledby="actions-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={3} id="actions-heading" className="dwp-project-section-title">
          {t('actions.panel.heading', { n: actions.length })}
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button icon={<PlusOutlined aria-hidden="true" />} onClick={() => setEditing('new')}>
          {t('actions.panel.add')}
        </Button>
      </div>

      {actions.length === 0 ? (
        <EmptyState
          compact
          title={t('actions.panel.empty')}
          description={t('actions.panel.emptyHint')}
        />
      ) : (
        <>
          <div className="dwp-project-form-row">
            <Typography.Text id="run-mode-label">{t('actions.panel.modeLabel')}</Typography.Text>
            <div role="group" aria-labelledby="run-mode-label">
              <Radio.Group
                size="small"
                optionType="button"
                value={mode}
                onChange={(event) => setMode(event.target.value as RunMode)}
                options={[
                  { value: 'concurrent', label: t('actions.panel.concurrent') },
                  { value: 'sequential', label: t('actions.panel.sequential') },
                ]}
              />
            </div>
            <Typography.Text type="secondary">
              {mode === 'sequential'
                ? t('actions.panel.sequentialHint')
                : t('actions.panel.concurrentHint')}
            </Typography.Text>
          </div>
          {ttyFeature.supported ? (
            <div className="dwp-project-form-row">
              <Checkbox
                checked={inTerminal}
                aria-describedby="run-tty-hint"
                onChange={(event) => setInTerminal(event.target.checked)}
              >
                {t('tty.run.option')}
              </Checkbox>
              <Typography.Text type="secondary" id="run-tty-hint">
                {t('tty.run.hint')}
                {isWindowsClient(typeof navigator === 'undefined' ? undefined : navigator.userAgent)
                  ? ` ${t('tty.run.windows')}`
                  : ''}
              </Typography.Text>
            </div>
          ) : null}
          {controls.error ? (
            <InlineError
              title={t('actions.panel.failed')}
              description={
                errorDomainCode(controls.error) === 'TTY_UNAVAILABLE'
                  ? t('tty.run.unavailable')
                  : describeRunError(controls.error)
              }
            />
          ) : null}
          <ul className="dwp-project-action-list">
            {actions.map((action) => {
              const activeExecution = activeByAction.get(action.id);
              const blockReason = runBlockReason(activeExecution);
              const reasonId = `run-reason-${action.id}`;
              return (
                <li key={action.id} className="dwp-project-action-item">
                  <div className="dwp-project-identity">
                    <span>
                      <strong>{action.name}</strong> <Tag>{action.category}</Tag>
                      {action.useShell ? (
                        <Tooltip title={t('actions.panel.shellTip')}>
                          <Tag
                            icon={<WarningFilled aria-hidden="true" />}
                            className="dwp-tag-caution"
                          >
                            {t('actions.panel.tagShell')}
                          </Tag>
                        </Tooltip>
                      ) : null}
                      {action.timeoutMs ? (
                        <Tag>
                          {t('actions.panel.tagTimeout', {
                            value: formatDuration(action.timeoutMs),
                          })}
                        </Tag>
                      ) : null}
                      {action.port ? (
                        <Tag>{t('actions.panel.tagPort', { port: action.port })}</Tag>
                      ) : null}
                      {(action.maxAttempts ?? 1) > 1 ? (
                        <Tag>{t('actions.panel.tagAttempts', { n: action.maxAttempts ?? 1 })}</Tag>
                      ) : null}
                    </span>
                    <TruncatedText text={describeCommand(action)} lines={2} mono secondary />
                  </div>
                  <div className="dwp-project-form-row">
                    {activeExecution && blockReason ? (
                      <>
                        <ExecutionStatus state={activeExecution.state} />
                        <Typography.Text type="secondary" id={reasonId} className="dwp-run-reason">
                          {blockReason}
                        </Typography.Text>
                      </>
                    ) : null}
                    <Button
                      type="primary"
                      icon={<CaretRightOutlined aria-hidden="true" />}
                      // Only this action is locked; others in the project still run in the chosen mode.
                      disabled={
                        blockReason !== null ||
                        (controls.starting && controls.startingActionId !== action.id) ||
                        (preflight.checking && preflight.checkingActionId !== action.id)
                      }
                      loading={
                        controls.startingActionId === action.id ||
                        preflight.checkingActionId === action.id
                      }
                      {...(blockReason ? { 'aria-describedby': reasonId } : {})}
                      onClick={() => preflight.requestRun(action, runRequestFor(mode, ttyRun))}
                    >
                      {t('actions.panel.run', { name: action.name })}
                    </Button>
                    <Button
                      icon={<EnvironmentOutlined aria-hidden="true" />}
                      aria-label={t('actions.panel.envAria', { name: action.name })}
                      onClick={() => setPreviewing(action)}
                    />
                    <Button
                      icon={<EditOutlined aria-hidden="true" />}
                      aria-label={t('actions.panel.editAria', { name: action.name })}
                      onClick={() => setEditing(action)}
                    />
                    <Button
                      danger
                      icon={<DeleteOutlined aria-hidden="true" />}
                      aria-label={t('actions.panel.deleteAria', { name: action.name })}
                      onClick={() => setDeleting(action)}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {preflight.dialog}
      {editing ? (
        <ActionFormModal
          key={editing === 'new' ? 'new' : editing.id}
          projectId={projectId}
          projectWorkingDirectory={projectWorkingDirectory}
          action={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {previewing ? (
        <ActionEnvPreviewModal action={previewing} onClose={() => setPreviewing(null)} />
      ) : null}
      {deleting ? (
        <DeleteActionModal
          action={deleting}
          projectId={projectId}
          activeExecution={activeByAction.get(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
