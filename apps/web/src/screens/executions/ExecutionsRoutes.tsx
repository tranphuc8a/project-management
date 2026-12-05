import { ExecutionDetailScreen } from './ExecutionDetailScreen';
import { ExecutionsScreen } from './ExecutionsScreen';
import { parseFocusSeq } from './output-focus';

/** Maps /executions and /executions/:id (optionally `?seq=` to mark one output line). */
export function ExecutionsRoutes({ pathname, search = '' }: { pathname: string; search?: string }) {
  const id = pathname.slice('/executions/'.length).split('/')[0] ?? '';
  if (pathname === '/executions' || id === '') return <ExecutionsScreen />;
  return (
    <ExecutionDetailScreen
      key={id}
      executionId={decodeURIComponent(id)}
      focusSeq={parseFocusSeq(search)}
    />
  );
}
