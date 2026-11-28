import { useMemo, useState } from 'react';
import { Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { listProjects, projectKeys } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { EnvPreview } from './EnvPreview';
import './environments.css';
import '../projects/projects.css';

/** "Giải biến": pick a project and an action, see the merged masked environment it would get. */
export function EnvPreviewPanel() {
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
        Giải biến theo action
      </Typography.Title>
      <Typography.Text type="secondary">
        Xem trước biến môi trường mà một action sẽ nhận khi chạy. Secret luôn được che; biến bắt
        buộc còn thiếu được nêu rõ trước khi bạn chạy.
      </Typography.Text>
      {projects.isPending ? (
        <LoadingState label="Đang tải danh sách project" />
      ) : projects.isError ? (
        <ErrorState
          title="Không tải được danh sách project"
          description={projects.error.message}
          onRetry={() => void projects.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có project nào"
          description="Nhập một project để giải biến."
        />
      ) : (
        <>
          <div className="dwp-project-form-row">
            <label htmlFor="env-preview-project" className="dwp-env-field-label">
              Project
            </label>
            <Select
              id="env-preview-project"
              className="dwp-env-select"
              placeholder="Chọn project"
              showSearch={{ optionFilterProp: 'label' }}
              value={projectId}
              options={items.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(value: string) => {
                setProjectId(value);
                setActionId(null);
              }}
            />
            <label htmlFor="env-preview-action" className="dwp-env-field-label">
              Action
            </label>
            <Select
              id="env-preview-action"
              className="dwp-env-select"
              placeholder={project ? 'Chọn action' : 'Chọn project trước'}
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
              title="Chọn project và action"
              description="Kết quả giải biến hiện ở đây."
            />
          )}
        </>
      )}
    </section>
  );
}
