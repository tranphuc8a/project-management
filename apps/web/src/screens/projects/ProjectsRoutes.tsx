import { ProjectDetailScreen } from './ProjectDetailScreen';
import { ProjectImportScreen } from './ProjectImportScreen';
import { ProjectsScreen } from './ProjectsScreen';

export type ProjectsPage = { title: string; description: string };

export function projectsPage(pathname: string): ProjectsPage {
  if (pathname === '/projects/import') {
    return {
      title: 'Import project',
      description: 'Phát hiện thư mục cục bộ, xem lại gợi ý và chỉ lưu những gì bạn chọn.',
    };
  }
  if (pathname === '/projects') {
    return {
      title: 'Projects',
      description: 'Tìm, nhóm và chạy project cục bộ; Build/Run/Stop ngay trong danh sách.',
    };
  }
  return {
    title: 'Chi tiết project',
    description: 'Modules, actions và output của lần chạy gần nhất.',
  };
}

/** Maps /projects, /projects/import and /projects/:id onto their screens. */
export function ProjectsRoutes({ pathname, search }: { pathname: string; search: string }) {
  if (pathname === '/projects/import') return <ProjectImportScreen />;
  if (pathname === '/projects') {
    const initialSearch = new URLSearchParams(search).get('search') ?? '';
    return <ProjectsScreen key={initialSearch} />;
  }
  const id = pathname.slice('/projects/'.length).split('/')[0] ?? '';
  const startEditing = new URLSearchParams(search).get('edit') === '1';
  return (
    <ProjectDetailScreen key={id} projectId={decodeURIComponent(id)} startEditing={startEditing} />
  );
}
