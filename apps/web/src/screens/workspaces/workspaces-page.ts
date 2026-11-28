// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type WorkspacesPage = { title: string; description: string };

export function workspacesPage(pathname: string): WorkspacesPage {
  if (pathname === '/workspaces') {
    return {
      title: 'Workspaces',
      description:
        'Nhóm project khởi động bằng một thao tác theo thứ tự phụ thuộc và dừng theo thứ tự ngược.',
    };
  }
  return {
    title: 'Chi tiết workspace',
    description: 'Member, đồ thị phụ thuộc, khởi động/dừng và trạng thái từng service.',
  };
}
