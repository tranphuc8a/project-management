import { useState } from 'react';
import { ArrowLeftOutlined, SearchOutlined } from '@ant-design/icons';
import { App as AntdApp, Alert, Button, Checkbox, Descriptions, Input, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDetectionDto } from '@dwp/contracts';
import { createProject, detectProject, importProject, projectKeys } from '../../api/projects';
import { InlineError, LoadingState, TruncatedText } from '../../design-system';
import { describeError, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import './projects.css';

type Selection = { actions: Set<string>; modules: Set<string> };

const emptySelection = (): Selection => ({ actions: new Set(), modules: new Set() });

function toggle(values: Set<string>, id: string, checked: boolean): Set<string> {
  const next = new Set(values);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

function DetectionSummary({ detection }: { detection: ProjectDetectionDto }) {
  const { t } = useT();
  return (
    <Descriptions
      size="small"
      column={{ xs: 1, md: 2 }}
      items={[
        { key: 'name', label: t('projects.import.suggestedName'), children: detection.name },
        {
          key: 'path',
          label: t('projects.label.path'),
          children: <TruncatedText text={detection.path} lines={2} mono />,
        },
        {
          key: 'language',
          label: t('projects.label.language'),
          children: detection.language ?? '—',
        },
        {
          key: 'framework',
          label: t('projects.label.framework'),
          children: detection.framework ?? '—',
        },
      ]}
    />
  );
}

function ManualCreate({ detection }: { detection: ProjectDetectionDto }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [name, setName] = useState(detection.name);
  const create = useMutation({
    mutationFn: () => createProject({ name: name.trim(), path: detection.path }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(t('projects.import.created', { name: project.name }));
      navigateTo(`/projects/${encodeURIComponent(project.id)}`);
    },
  });
  return (
    <div role="group" className="dwp-import-section" aria-label={t('projects.import.manualAria')}>
      <Typography.Text>{t('projects.import.manualIntro')}</Typography.Text>
      <div className="dwp-project-form-row">
        <Input
          aria-label={t('projects.import.nameAria')}
          value={name}
          maxLength={200}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="primary"
          disabled={name.trim().length === 0}
          loading={create.isPending}
          onClick={() => create.mutate()}
        >
          {t('projects.import.createManual')}
        </Button>
      </div>
      {create.isError ? (
        <InlineError
          title={t('projects.import.createFailed')}
          description={describeError(create.error, { scope: 'project' }).description}
        />
      ) : null}
    </div>
  );
}

function ReadyReview({ detection }: { detection: ProjectDetectionDto }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const accept = [...selection.actions, ...selection.modules];
  const importMutation = useMutation({
    mutationFn: () => importProject(detection.path, accept),
    onSuccess: async ({ project, actions }) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(
        t('projects.import.imported', { name: project.name, n: actions.length }),
      );
      navigateTo(`/projects/${encodeURIComponent(project.id)}`);
    },
  });

  return (
    <div role="group" className="dwp-import-section" aria-label={t('projects.import.reviewAria')}>
      <Typography.Text type="secondary">{t('projects.import.reviewIntro')}</Typography.Text>
      <fieldset className="dwp-import-fieldset">
        <legend>{t('projects.import.actionLegend', { n: detection.actions.length })}</legend>
        {detection.actions.length === 0 ? (
          <Typography.Text type="secondary">{t('projects.import.noActions')}</Typography.Text>
        ) : (
          detection.actions.map((action) => (
            <div key={action.id}>
              <Checkbox
                checked={selection.actions.has(action.id)}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    actions: toggle(current.actions, action.id, event.target.checked),
                  }))
                }
              >
                <strong>{action.name}</strong>{' '}
                <Typography.Text type="secondary">({action.category})</Typography.Text>{' '}
                <code>{[action.executable, ...action.args].join(' ')}</code>
              </Checkbox>
            </div>
          ))
        )}
      </fieldset>
      {detection.modules.length > 0 ? (
        <fieldset className="dwp-import-fieldset">
          <legend>{t('projects.import.moduleLegend', { n: detection.modules.length })}</legend>
          {detection.modules.map((module) => (
            <div key={module.id}>
              <Checkbox
                checked={selection.modules.has(module.id)}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    modules: toggle(current.modules, module.id, event.target.checked),
                  }))
                }
              >
                <strong>{module.name}</strong>{' '}
                <Typography.Text type="secondary">({module.kind})</Typography.Text>{' '}
                <code className="dwp-wrap-code">{module.path}</code>
              </Checkbox>
            </div>
          ))}
        </fieldset>
      ) : null}
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          loading={importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {t('projects.import.importBtn')}
        </Button>
        <Typography.Text type="secondary" role="status">
          {selection.actions.size === 0
            ? t('projects.import.noneSelected')
            : t('projects.import.selected', {
                actions: selection.actions.size,
                modules: selection.modules.size,
              })}
        </Typography.Text>
      </div>
      {importMutation.isError ? (
        <InlineError
          title={t('projects.import.importFailed')}
          description={describeError(importMutation.error, { scope: 'project' }).description}
        />
      ) : null}
    </div>
  );
}

function DetectionOutcome({ detection }: { detection: ProjectDetectionDto }) {
  const { t } = useT();
  const warnings = detection.warnings.length > 0 && (
    <Alert
      type="warning"
      showIcon
      title={t('projects.import.warnTitle')}
      description={
        <ul className="dwp-import-warnings">
          {detection.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      }
    />
  );

  if (detection.status === 'duplicate') {
    return (
      <div className="dwp-project-panel">
        <Alert
          type="info"
          showIcon
          title={t('projects.import.dupTitle')}
          description={t('projects.import.dupDesc')}
        />
        <DetectionSummary detection={detection} />
        <div>
          <Button
            type="primary"
            onClick={() => navigateTo(`/projects?search=${encodeURIComponent(detection.path)}`)}
          >
            {t('projects.import.viewExisting')}
          </Button>
        </div>
      </div>
    );
  }

  if (detection.status === 'conflict' || detection.status === 'unknown') {
    return (
      <div className="dwp-project-panel">
        <Alert
          type="warning"
          showIcon
          title={
            detection.status === 'conflict'
              ? t('projects.import.conflictTitle')
              : t('projects.import.unknownTitle')
          }
          description={
            detection.status === 'conflict'
              ? t('projects.import.conflictDesc')
              : t('projects.import.unknownDesc')
          }
        />
        {warnings}
        <DetectionSummary detection={detection} />
        <ManualCreate detection={detection} />
      </div>
    );
  }

  return (
    <div className="dwp-project-panel">
      <Alert type="success" showIcon title={t('projects.import.detected')} />
      {warnings}
      <DetectionSummary detection={detection} />
      <ReadyReview detection={detection} />
    </div>
  );
}

export function ProjectImportScreen() {
  const { t } = useT();
  const [path, setPath] = useState('');
  const detect = useMutation({ mutationFn: detectProject });
  const trimmed = path.trim();

  const runDetect = () => {
    if (trimmed.length > 0 && !detect.isPending) detect.mutate(trimmed);
  };

  return (
    <div className="dwp-projects-screen">
      <div>
        <Button
          type="link"
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/projects')}
        >
          {t('projects.btn.back')}
        </Button>
      </div>
      <div className="dwp-project-panel">
        <label htmlFor="import-path">
          <Typography.Text strong>{t('projects.import.pathLabel')}</Typography.Text>
        </label>
        <div className="dwp-project-form-row">
          <Input
            id="import-path"
            value={path}
            placeholder={t('projects.import.pathPlaceholder')}
            spellCheck={false}
            onChange={(event) => {
              setPath(event.target.value);
              detect.reset();
            }}
            onPressEnter={runDetect}
          />
          <Button
            type="primary"
            icon={<SearchOutlined aria-hidden="true" />}
            disabled={trimmed.length === 0}
            loading={detect.isPending}
            onClick={runDetect}
          >
            {t('projects.import.detect')}
          </Button>
        </div>
        <Typography.Text type="secondary">{t('projects.import.detectHint')}</Typography.Text>
      </div>
      {detect.isPending ? <LoadingState label={t('projects.import.detecting')} /> : null}
      {detect.isError ? (
        <InlineError
          title={t('projects.import.detectFailed')}
          description={describeError(detect.error, { scope: 'project' }).description}
          onRetry={runDetect}
        />
      ) : null}
      {detect.data ? <DetectionOutcome key={detect.data.path} detection={detect.data} /> : null}
    </div>
  );
}
