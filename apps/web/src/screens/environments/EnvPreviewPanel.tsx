import { useMemo, useState } from 'react';
import { Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { listProjects, projectKeys } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { describeEnvError } from './env-model';
import { EnvPreview } from './EnvPreview';
import './environments.css';
import '../projects/projects.css';

/** "Giải biến": pick a project and an action, see the merged masked environment it would get. */
export function EnvPreviewPanel() {
  const { t } = useT();
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const [projectId, setProjectId] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const items = useMemo(() => projects.data?.data ?? [], [projects.data]);
  const project = items.find((item) => item.id === projectId) ?? null;
  const action = project?.actions.find((item) => item.id === actionId) ?? null;

  return (
    <section className="dwp-project-panel" aria-labelledby="env-preview-heading">
      <Typography.Title level={2} id="env-preview-heading" className="dwp-project-section-title">
        {t('env.previewPanel.heading')}
      </Typography.Title>
      <Typography.Text type="secondary">{t('env.previewPanel.intro')}</Typography.Text>
      {projects.isPending ? (
        <LoadingState label={t('env.previewPanel.loading')} />
      ) : projects.isError ? (
        <ErrorState
          title={t('env.previewPanel.loadFailed')}
          description={describeEnvError(projects.error).description}
          onRetry={() => void projects.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title={t('env.previewPanel.noProjects')}
          description={t('env.previewPanel.noProjectsHint')}
        />
      ) : (
        <>
          <div className="dwp-project-form-row">
            <label htmlFor="env-preview-project" className="dwp-env-field-label">
              {t('env.previewPanel.project')}
            </label>
            <Select
              id="env-preview-project"
              className="dwp-env-select"
              placeholder={t('env.previewPanel.pickProject')}
              showSearch={{ optionFilterProp: 'label' }}
              value={projectId}
              options={items.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(value: string) => {
                setProjectId(value);
                setActionId(null);
              }}
            />
            <label htmlFor="env-preview-action" className="dwp-env-field-label">
              {t('env.previewPanel.action')}
            </label>
            <Select
              id="env-preview-action"
              className="dwp-env-select"
              placeholder={
                project ? t('env.previewPanel.pickAction') : t('env.previewPanel.pickProjectFirst')
              }
              disabled={!project}
              value={actionId}
              options={(project?.actions ?? []).map((item) => ({
                value: item.id,
                label: item.name,
              }))}
              onChange={(value: string) => setActionId(value)}
            />
          </div>
          {project && action ? (
            <EnvPreview
              key={action.id}
              actionId={action.id}
              actionLabel={`${project.name} · ${action.name}`}
            />
          ) : (
            <EmptyState
              compact
              title={t('env.previewPanel.pickBoth')}
              description={t('env.previewPanel.pickBothHint')}
            />
          )}
        </>
      )}
    </section>
  );
}
