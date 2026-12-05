import type { MouseEvent } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { FirstErrorLocationDto } from '@dwp/contracts';
import { analyticsKeys, getExecutionSummary } from '../../api/analytics';
import { navigateTo } from '../../shell/navigation';
import { executionErrorPath } from '../executions/output-focus';

/**
 * First error line (`firstError`) of several executions, fetched once each and cached, so that a
 * link to a failed execution can already carry `?seq=` when the user clicks it (SC-004).
 * `undefined` = still loading; `null` = loaded, no error line known.
 */
export function useFirstErrors(executionIds: readonly string[]) {
  const results = useQueries({
    queries: executionIds.map((id) => ({
      queryKey: analyticsKeys.execution(id),
      queryFn: () => getExecutionSummary(id),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const map = new Map<string, FirstErrorLocationDto | null | undefined>();
  executionIds.forEach((id, index) => {
    const result = results[index];
    if (!result) return;
    if (result.isSuccess) map.set(id, result.data.firstError ?? null);
    else if (result.isError) map.set(id, null);
    else map.set(id, undefined);
  });
  return map;
}

/**
 * Click handler for a link to a failed execution whose first error line has not loaded yet:
 * it resolves the line first and then navigates, so a fast click still lands on `?seq=`.
 * When the value is already known the link works as a plain `<a href>`.
 */
export function useFirstErrorClick() {
  const queryClient = useQueryClient();
  return (executionId: string, known: FirstErrorLocationDto | null | undefined) =>
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (known !== undefined) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      void queryClient
        .fetchQuery({
          queryKey: analyticsKeys.execution(executionId),
          queryFn: () => getExecutionSummary(executionId),
          staleTime: 30_000,
        })
        .then((summary) => summary.firstError ?? null)
        .catch(() => null)
        .then((firstError) => navigateTo(executionErrorPath(executionId, firstError)));
    };
}
