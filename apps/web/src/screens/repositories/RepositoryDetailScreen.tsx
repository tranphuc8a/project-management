import { useState } from 'react';
import { ArrowLeftOutlined, EditOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ApiClientError } from '../../api/client';
import { getRepo, repoKeys } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { InitRepositoryModal } from './AddRepositoryModal';
import { EditRepositoryModal, UnregisterRepositoryModal } from './RepoManageModals';
import { RepositoryView } from './RepositoryView';
import { describeRepoError, repoKind, repoKindLabels } from './repo-model';
import { useRefreshRepo } from './useRepoMutations';
import './repositories.css';
import '../projects/projects.css';

const LIST_PATH = '/repositories';

/** /repositories/:id: the record, its management actions and (for a Git folder) its Git tabs. */
export function RepositoryDetailScreen({ repoId }: { repoId: string }) {
  const repo = useQuery({
    queryKey: repoKeys.detail(repoId),
    queryFn: () => getRepo(repoId),
    retry: (count, error) =>
      !(error instanceof ApiClientError && error.status === 404) && count < 2,
  });
  const refresh = useRefreshRepo();
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'init' | null>(null);

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo(LIST_PATH)}
    >
      Danh sách repository
    </Button>
  );

  if (repo.isPending) return <LoadingState label="Đang tải repository" />;
  if (repo.isError) {
    const failure = describeRepoError(repo.error);
    const missing = repo.error instanceof ApiClientError && repo.error.status === 404;
    return missing ? (
      <EmptyState
        title={failure.title}
        description={failure.hint ? `${failure.description} ${failure.hint}` : failure.description}
        action={back}
      />
    ) : (
      <ErrorState
        title="Không tải được repository"
        description={failure.description}
        onRetry={() => void repo.refetch()}
      />
    );
  }

  const data = repo.data;
  const kind = repoKind(data);

  return (
    <div className="dwp-projects-screen">
      <div>{back}</div>
      <section className="dwp-project-panel" aria-labelledby="repo-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="repo-heading" className="dwp-project-section-title">
            {data.name}
          </Typography.Title>
          <Tag
            color={kind === 'git' ? 'processing' : 'default'}
            {...(kind === 'missing' ? { className: 'dwp-repo-tag-missing' } : {})}
          >
            {repoKindLabels[kind]}
          </Tag>
          <span className="dwp-projects-toolbar-spacer" />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={refresh.isPending}
            onClick={() => refresh.mutate(data)}
          >
            Làm mới trạng thái
          </Button>
          <Button icon={<EditOutlined aria-hidden="true" />} onClick={() => setDialog('edit')}>
            Sửa thông tin
          </Button>
          <Button danger onClick={() => setDialog('remove')}>
            Xóa khỏi danh sách…
          </Button>
        </div>
        <Typography.Text type="secondary" className="dwp-project-path">
          {data.path}
        </Typography.Text>
        {data.description ? (
          <Typography.Paragraph type="secondary">{data.description}</Typography.Paragraph>
        ) : null}
        {data.tags.length > 0 ? (
          <span className="dwp-project-tags" aria-label="Tag của repository">
            {data.tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </span>
        ) : null}
        {data.projects.length > 0 ? (
          <Typography.Text type="secondary">
            Project dùng thư mục này:{' '}
            {data.projects.map((project, index) => (
              <span key={project.id}>
                {index > 0 ? ', ' : null}
                <Button
                  type="link"
                  size="small"
                  onClick={() => navigateTo(`/projects/${encodeURIComponent(project.id)}`)}
                >
                  {project.name}
                </Button>
              </span>
            ))}
          </Typography.Text>
        ) : null}
      </section>

      {!data.exists ? (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title="Thư mục không còn tồn tại"
          description="Thư mục này đã bị đổi tên, di chuyển hoặc xóa. Khôi phục thư mục rồi làm mới trạng thái, hoặc xóa bản ghi khỏi danh sách (không ảnh hưởng file)."
        />
      ) : !data.isGit ? (
        <EmptyState
          title="Thư mục này chưa phải repository Git"
          description="Bạn vẫn quản lý được nó trong danh sách. Khởi tạo git để xem thay đổi, nhánh, remote, tag và đồng bộ. Đã git init ở ngoài portal? Chọn Làm mới trạng thái."
          action={
            <Button type="primary" onClick={() => setDialog('init')}>
              Khởi tạo git (git init)…
            </Button>
          }
        />
      ) : (
        <RepositoryView key={data.id} repo={data} />
      )}

      {dialog === 'edit' ? (
        <EditRepositoryModal repo={data} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'remove' ? (
        <UnregisterRepositoryModal
          repo={data}
          onClose={() => setDialog(null)}
          onDone={() => navigateTo(LIST_PATH)}
        />
      ) : null}
      {dialog === 'init' ? (
        <InitRepositoryModal repo={data} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
