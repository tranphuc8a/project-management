import { useState } from 'react';
import {
  ArrowLeftOutlined,
  CaretRightOutlined,
  CheckCircleOutlined,
  PlusOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Form,
  Input,
  Segmented,
  Select,
  Switch,
  Typography,
} from 'antd';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkflowDto, WorkflowValidationResultDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { listActions, listProjects, projectKeys } from '../../api/projects';
import {
  createWorkflow,
  getWorkflow,
  runWorkflow,
  updateWorkflow,
  validateWorkflow,
  workflowKeys,
} from '../../api/workflows';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { WorkflowNodeEditor, type ActionOptionGroup } from './WorkflowNodeEditor';
import {
  definitionToDrafts,
  definitionToJson,
  describeWorkflowError,
  draftsToDefinition,
  emptyWorkflowForm,
  formFromWorkflow,
  groupIssues,
  isRemoteIssue,
  newNodeDraft,
  parseDefinitionJson,
  removeNode,
  renameNode,
  remoteNotice,
  validateDrafts,
  validateWorkflowForm,
  validationSummary,
  workflowCreateRequest,
  workflowPath,
  workflowRunPath,
  workflowUpdateRequest,
  type DefinitionInput,
  type DraftIssue,
  type NodeDraft,
  type ServerIssue,
  type WorkflowFailure,
  type WorkflowFormValues,
} from './workflow-model';
import '../executions/executions.css';
import '../projects/projects.css';
import './workflows.css';

type Mode = 'structured' | 'json';

const MAX_ACTION_PROJECTS = 30;

function WorkflowEditor({ workflow }: { workflow: WorkflowDto | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [values, setValues] = useState<WorkflowFormValues>(
    workflow ? formFromWorkflow(workflow) : emptyWorkflowForm,
  );
  const [drafts, setDrafts] = useState<NodeDraft[]>(() =>
    workflow ? definitionToDrafts(workflow.definition) : [newNodeDraft([])],
  );
  const [mode, setMode] = useState<Mode>('structured');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [localIssues, setLocalIssues] = useState<DraftIssue[]>([]);
  const [validation, setValidation] = useState<WorkflowValidationResultDto | null>(null);
  const [failure, setFailure] = useState<WorkflowFailure | null>(null);

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: false, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: false, limit: 200 }),
  });
  const projectList = projects.data?.data ?? [];
  const actionProjects = (
    values.projectId
      ? projectList.filter((project) => project.id === values.projectId)
      : projectList
  ).slice(0, MAX_ACTION_PROJECTS);
  const actionQueries = useQueries({
    queries: actionProjects.map((project) => ({
      queryKey: projectKeys.actions(project.id),
      queryFn: () => listActions(project.id),
    })),
  });
  const actionGroups: ActionOptionGroup[] = actionProjects.flatMap((project, index) => {
    const actions = actionQueries[index]?.data ?? [];
    return actions.length === 0
      ? []
      : [
          {
            label: project.name,
            options: actions.map((action) => ({ value: action.id, label: action.name })),
          },
        ];
  });
  const actionsLoading = actionQueries.some((query) => query.isPending);

  /** Any edit makes earlier check results stale: a "valid" banner must never outlive its draft. */
  const clearResults = () => {
    setValidation(null);
    setLocalIssues([]);
    setFailure(null);
  };

  const setDraft = (index: number, patch: Partial<NodeDraft>) => {
    clearResults();
    setDrafts((current) =>
      current.map((draft, position) => (position === index ? { ...draft, ...patch } : draft)),
    );
  };

  /** The definition to validate/save, or null after showing what is wrong with it. */
  const currentDefinition = (): DefinitionInput | null => {
    setFailure(null);
    setJsonError(null);
    if (mode === 'json') {
      const parsed = parseDefinitionJson(jsonText);
      if (!parsed.ok) {
        setJsonError(parsed.error);
        return null;
      }
      setLocalIssues([]);
      return parsed.definition;
    }
    const issues = validateDrafts(drafts);
    setLocalIssues(issues);
    if (issues.length > 0) {
      setValidation(null);
      return null;
    }
    return draftsToDefinition(drafts);
  };

  const check = useMutation({
    mutationFn: (definition: DefinitionInput) => validateWorkflow({ definition }),
    onSuccess: (result) => setValidation(result),
    onError: (error) => setFailure(describeWorkflowError(error)),
  });

  const save = useMutation({
    mutationFn: (definition: DefinitionInput) =>
      workflow
        ? updateWorkflow(workflow.id, workflowUpdateRequest(values, workflow, definition))
        : createWorkflow(workflowCreateRequest(values, definition)),
    onSuccess: async (saved) => {
      queryClient.setQueryData(workflowKeys.detail(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: workflowKeys.lists });
      void message.success(
        workflow ? t('wf.editor.saved') : t('wf.editor.created', { name: saved.name }),
      );
      if (!workflow) navigateTo(workflowPath(saved.id));
    },
    onError: (error) => {
      const described = describeWorkflowError(error);
      setFailure(described);
      if (described.code === 'WORKFLOW_NAME_CONFLICT') setNameError(t('wf.editor.nameTaken'));
      if (described.code === 'WORKFLOW_INVALID') {
        setValidation({ valid: false, issues: described.issues });
      }
    },
  });

  const run = useMutation({
    mutationFn: () => runWorkflow((workflow as WorkflowDto).id),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists });
      navigateTo(workflowRunPath(created.id));
    },
    onError: (error) => setFailure(describeWorkflowError(error)),
  });

  const onValidate = () => {
    const definition = currentDefinition();
    if (definition) check.mutate(definition);
  };

  const onSave = () => {
    const errors = validateWorkflowForm(values);
    setNameError(errors.name ?? null);
    const definition = currentDefinition();
    if (errors.name || !definition) return;
    save.mutate(definition);
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setJsonError(null);
    if (next === 'json') {
      setJsonText(definitionToJson(draftsToDefinition(drafts)));
      setMode('json');
      return;
    }
    const parsed = parseDefinitionJson(jsonText);
    if (!parsed.ok) {
      setJsonError(parsed.error);
      return;
    }
    setDrafts(definitionToDrafts(parsed.definition));
    setLocalIssues([]);
    setMode('structured');
  };

  const serverIssues: ServerIssue[] = validation?.issues ?? [];
  const grouped = groupIssues(serverIssues, drafts);
  const busy = check.isPending || save.isPending;

  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        <Button
          type="link"
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/workflows')}
        >
          {t('wf.editor.back')}
        </Button>
        <span className="dwp-projects-toolbar-spacer" />
        {workflow ? (
          <Button
            icon={<CaretRightOutlined aria-hidden="true" />}
            loading={run.isPending}
            onClick={() => run.mutate()}
          >
            {t('wf.editor.runSaved')}
          </Button>
        ) : null}
      </div>

      <section className="dwp-exec-panel" aria-labelledby="workflow-meta-heading">
        <Typography.Title level={2} id="workflow-meta-heading" className="dwp-exec-heading">
          {t('wf.editor.metaHeading')}
        </Typography.Title>
        <Form layout="vertical" autoComplete="off" onFinish={onSave}>
          <Form.Item
            label={t('wf.editor.name')}
            htmlFor="workflow-name"
            required
            validateStatus={nameError ? 'error' : ''}
            help={nameError ?? undefined}
          >
            <Input
              id="workflow-name"
              value={values.name}
              maxLength={200}
              onChange={(event) => {
                setNameError(null);
                clearResults();
                setValues({ ...values, name: event.target.value });
              }}
            />
          </Form.Item>
          <Form.Item label={t('wf.editor.description')} htmlFor="workflow-description">
            <Input.TextArea
              id="workflow-description"
              rows={2}
              maxLength={4000}
              value={values.description}
              onChange={(event) => {
                clearResults();
                setValues({ ...values, description: event.target.value });
              }}
            />
          </Form.Item>
          <Form.Item
            label={t('wf.editor.project')}
            htmlFor="workflow-project"
            extra={t('wf.editor.projectExtra')}
          >
            <Select
              className="dwp-wf-select"
              id="workflow-project"
              allowClear
              placeholder={t('wf.editor.projectPlaceholder')}
              loading={projects.isPending}
              value={values.projectId ?? undefined}
              showSearch={{ optionFilterProp: 'label' }}
              options={projectList.map((project) => ({ value: project.id, label: project.name }))}
              onChange={(projectId: string | undefined) => {
                clearResults();
                setValues({ ...values, projectId: projectId ?? null });
              }}
            />
          </Form.Item>
          <Form.Item label={t('wf.editor.template')} extra={t('wf.editor.templateExtra')}>
            <Switch
              checked={values.isTemplate}
              aria-label={t('wf.editor.templateAria')}
              onChange={(isTemplate) => {
                clearResults();
                setValues({ ...values, isTemplate });
              }}
            />
          </Form.Item>
        </Form>
      </section>

      <section className="dwp-exec-panel" aria-labelledby="definition-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="definition-heading" className="dwp-exec-heading">
            {t('wf.editor.definition')}
          </Typography.Title>
          <Segmented<Mode>
            aria-label={t('wf.editor.modeAria')}
            value={mode}
            options={[
              { value: 'structured', label: t('wf.editor.modeStructured') },
              { value: 'json', label: 'JSON' },
            ]}
            onChange={switchMode}
          />
        </div>
        <Typography.Text type="secondary">{t('wf.editor.localOnly')}</Typography.Text>
        {jsonError ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title={t('wf.editor.jsonError')}
            description={jsonError}
          />
        ) : null}

        {mode === 'json' ? (
          <Input.TextArea
            className="dwp-wf-json"
            aria-label={t('wf.editor.jsonAria')}
            rows={18}
            spellCheck={false}
            value={jsonText}
            onChange={(event) => {
              clearResults();
              setJsonText(event.target.value);
            }}
          />
        ) : drafts.length === 0 ? (
          <EmptyState
            compact
            title={t('wf.editor.noNodes')}
            description={t('wf.editor.noNodesHint')}
          />
        ) : (
          <div className="dwp-wf-nodes">
            {drafts.map((draft, index) => (
              <WorkflowNodeEditor
                key={draft.key}
                index={index}
                draft={draft}
                others={drafts}
                actionGroups={actionGroups}
                actionsLoading={actionsLoading}
                localIssues={localIssues.filter((issue) => issue.index === index)}
                serverIssues={grouped.byNode.get(index) ?? []}
                onChange={(patch) => setDraft(index, patch)}
                onRename={(id) => {
                  clearResults();
                  setDrafts((current) => renameNode(current, index, id));
                }}
                onRemove={() => {
                  clearResults();
                  setDrafts((current) => removeNode(current, index));
                }}
              />
            ))}
          </div>
        )}
        {mode === 'structured' ? (
          <div>
            <Button
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={() => {
                clearResults();
                setDrafts((current) => [...current, newNodeDraft(current.map((item) => item.id))]);
              }}
            >
              {t('wf.editor.addNode')}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="validate-heading">
        <Typography.Title level={2} id="validate-heading" className="dwp-exec-heading">
          {t('wf.editor.checkHeading')}
        </Typography.Title>
        <div className="dwp-ws-controls">
          <Button
            icon={<CheckCircleOutlined aria-hidden="true" />}
            loading={check.isPending}
            disabled={busy}
            onClick={onValidate}
          >
            {t('wf.editor.check')}
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined aria-hidden="true" />}
            loading={save.isPending}
            disabled={busy}
            onClick={onSave}
          >
            {workflow ? t('wf.editor.save') : t('workflows.create')}
          </Button>
        </div>
        {localIssues.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            role="alert"
            title={t('wf.editor.localIssues', { n: localIssues.length })}
            description={t('wf.editor.localIssuesHint')}
          />
        ) : null}
        {validation ? (
          <div role="status" className="dwp-wf-validation">
            {validation.valid ? (
              <Alert
                type="success"
                showIcon
                title={t('wf.editor.valid')}
                description={t('wf.editor.validHint')}
              />
            ) : (
              <Alert
                type="error"
                showIcon
                title={validationSummary(validation)}
                description={
                  <>
                    {validation.issues.some(isRemoteIssue) ? (
                      <p className="dwp-wf-remote">{remoteNotice()}</p>
                    ) : null}
                    <ul className="dwp-wf-issues" aria-label={t('wf.editor.issuesAria')}>
                      {validation.issues.map((issue) => (
                        <li key={`${issue.path}-${issue.message}`}>
                          <code>{issue.path}</code>: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </>
                }
              />
            )}
          </div>
        ) : null}
        {failure ? <InlineError title={failure.title} description={failure.description} /> : null}
      </section>
    </div>
  );
}

/** `/workflows/new` and `/workflows/:id`: the structured editor (with a JSON mode). */
export function WorkflowEditorScreen({ workflowId }: { workflowId: string | null }) {
  const { t } = useT();
  const workflow = useQuery({
    queryKey: workflowKeys.detail(workflowId ?? ''),
    queryFn: () => getWorkflow(workflowId ?? ''),
    enabled: workflowId !== null,
    // The editor owns its draft; a background refetch must not replace what the user is typing.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
  });

  if (workflowId === null) return <WorkflowEditor workflow={null} />;
  if (workflow.isPending) return <LoadingState label={t('wf.editor.loading')} />;
  if (workflow.isError) {
    const missing = workflow.error instanceof ApiClientError && workflow.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        <Button
          type="link"
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/workflows')}
        >
          {t('wf.editor.back')}
        </Button>
        {missing ? (
          <EmptyState title={t('wf.editor.notFound')} description={t('wf.editor.notFoundHint')} />
        ) : (
          <ErrorState
            title={t('wf.editor.loadError')}
            description={describeWorkflowError(workflow.error).description}
            onRetry={() => void workflow.refetch()}
          />
        )}
      </div>
    );
  }
  return <WorkflowEditor key={workflow.data.id} workflow={workflow.data} />;
}
