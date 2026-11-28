// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type WorkflowsPage = { title: string; description: string };

export function workflowsPage(pathname: string): WorkflowsPage {
  if (pathname.startsWith('/workflow-runs/')) {
    return {
      title: 'Chi tiết run workflow',
      description: 'Trạng thái từng node, output và hủy cả cây tiến trình.',
    };
  }
  if (pathname === '/workflows/new') {
    return {
      title: 'Tạo workflow',
      description: 'Dựng các node cục bộ, điều kiện, retry và phụ thuộc; kiểm tra trước khi lưu.',
    };
  }
  if (pathname.startsWith('/workflows/')) {
    return {
      title: 'Sửa workflow',
      description: 'Chỉnh định nghĩa, kiểm tra và chạy workflow.',
    };
  }
  return {
    title: 'Workflows',
    description: 'Chuỗi hành động và script cục bộ có điều kiện, retry và phụ thuộc; lịch sử run.',
  };
}
