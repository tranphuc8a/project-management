import type { ExecutionStateDto } from '@dwp/contracts';
import { StatusTag } from '../../design-system';
import { statusKey } from '../executions/execution-state';

export function ExecutionStatus({ state }: { state: ExecutionStateDto | undefined }) {
  return <StatusTag kind="execution" state={statusKey(state)} />;
}
