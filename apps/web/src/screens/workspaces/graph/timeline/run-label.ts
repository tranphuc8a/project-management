import type { WorkspaceRunDto } from '@dwp/contracts';
import { translate } from '../../../../i18n';
import { formatDuration, formatTimestamp } from '../../../executions/execution-state';
import { operationLabel, runStatusDisplay } from '../../workspace-model';

/** "05/12 14:03:11 · Chạy · Hoàn tất": enough to tell two runs apart in a select. */
export function runOptionLabel(run: WorkspaceRunDto): string {
  return translate('wsdag.tl.run.option', {
    when: formatTimestamp(run.startedAt),
    operation: operationLabel(run.operation),
    status: runStatusDisplay(run.status).label,
  });
}

/** Wall-clock length of a run (null while it goes on). */
export function runWallMs(run: Pick<WorkspaceRunDto, 'startedAt' | 'finishedAt'>): number | null {
  return run.finishedAt === null ? null : Math.max(0, run.finishedAt - run.startedAt);
}

export const wallText = (ms: number | null): string =>
  ms === null ? translate('wsdag.tl.unfinished') : formatDuration(ms);
