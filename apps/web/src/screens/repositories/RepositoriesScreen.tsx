import { useEffect, useMemo, useState } from 'react';
import { Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { listProjects, projectKeys } from '../../api/projects';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { RepositoryView } from './RepositoryView';
import './repositories.css';
import '../projects/projects.css';

const LAST_PROJECT_KEY = 'dwp.repositories.project';

function readLastProject(): string | null {
  try {
    return window.localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

function rememberProject(projectId: string): void {
  try {
    window.localStorage.setItem(LAST_PROJECT_KEY, projectId);
  } catch {
    // The choice is a convenience only.
  }
}

/** /repositories: pick a project, then work with its Git repository. */
export function RepositoriesScreen({
  initialProjectId,
}: {
  initialProjectId?: string | undefined;
}) {
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: false, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: false, limit: 200 }),
  });
  const items = useMemo(() => projects.data?.data ?? [], [projects.data]);
  const [chosen, setChosen] = useState<string | null>(initialProjectId ?? readLastProject());
  // One project needs no choosing: the screen opens straight onto it.
  const projectId =
    items.find((item) => item.id === chosen)?.id ??
    (items.length === 1 ? (items[0]?.id ?? null) : null);
  const project = items.find((item) => item.id === projectId) ?? null;

  useEffect(() => {
    if (!projectId) return;
    rememberProject(projectId);
    const url = new URL(window.location.href);
    if (url.searchParams.get('project') !== projectId) {
      url.searchParams.set('project', projectId);
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    }
  }, [projectId]);

  return (
    <div className="dwp-projects-screen">
      <section className="dwp-project-panel" aria-labelledby="git-project-heading">
        <Typography.Title level={2} id="git-project-heading" className="dwp-project-section-title">
          Project
        </Typography.Title>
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
            description="Nhập một project (thư mục gốc là repository Git) để xem trạng thái Git."
          />
        ) : (
          <div className="dwp-project-form-row">
            <label htmlFor="git-project-select" className="dwp-git-label">
              Chọn project
            </label>
            <Select
              id="git-project-select"
              className="dwp-git-select"
              placeholder="Chọn project"
              showSearch={{ optionFilterProp: 'label' }}
              value={projectId}
              options={items.map((item) => ({ value: item.id, label: item.name }))}
              onChange={(value: string) => setChosen(value)}
            />
            <Typography.Text type="secondary">
              Repository là thư mục gốc của project; portal không nhận đường dẫn repository từ trình
              duyệt.
            </Typography.Text>
          </div>
        )}
      </section>
      {project ? (
        <RepositoryView key={project.id} projectId={project.id} projectName={project.name} />
      ) : items.length > 0 ? (
        <EmptyState
          compact
          title="Chọn project để bắt đầu"
          description="Trạng thái, diff, stage và commit hiện ở đây sau khi bạn chọn project."
        />
      ) : null}
    </div>
  );
}
