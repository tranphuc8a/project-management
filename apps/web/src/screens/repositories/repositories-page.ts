// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type RepositoriesPage = { title: string; description: string };

export function repositoriesPage(pathname = '/repositories'): RepositoriesPage {
  if (pathname === '/repositories' || pathname === '/repositories/') {
    return {
      title: 'Repositories',
      description:
        'Repository độc lập với project: thêm thư mục có sẵn (kể cả chưa phải git), clone từ remote, quản lý nhánh, remote, tag và đồng bộ.',
    };
  }
  return {
    title: 'Chi tiết repository',
    description:
      'Thay đổi, lịch sử, nhánh, remote, tag và đồng bộ; thao tác hủy diệt luôn cần xác nhận.',
  };
}

/** `?project=<id>` of the older screen: the repository of that project. Anything else is ignored. */
export function projectFromSearch(search: string): string | undefined {
  const value = new URLSearchParams(search).get('project');
  return value && value.length <= 200 ? value : undefined;
}
