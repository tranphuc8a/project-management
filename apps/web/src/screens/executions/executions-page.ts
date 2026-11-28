// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type ExecutionsPage = { title: string; description: string };

export function executionsPage(pathname: string): ExecutionsPage {
  if (pathname === '/executions') {
    return {
      title: 'Executions',
      description: 'Hàng đợi, lịch sử và output của các lần chạy action.',
    };
  }
  return {
    title: 'Chi tiết execution',
    description: 'Trạng thái, các lần thử, lệnh đã chạy và output.',
  };
}
