import { ExecutionDetailScreen } from './ExecutionDetailScreen';
import { ExecutionsScreen } from './ExecutionsScreen';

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

/** Maps /executions and /executions/:id onto their screens. */
export function ExecutionsRoutes({ pathname }: { pathname: string }) {
  const id = pathname.slice('/executions/'.length).split('/')[0] ?? '';
  if (pathname === '/executions' || id === '') return <ExecutionsScreen />;
  return <ExecutionDetailScreen key={id} executionId={decodeURIComponent(id)} />;
}
