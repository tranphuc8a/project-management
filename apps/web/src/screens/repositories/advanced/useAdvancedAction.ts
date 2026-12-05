import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { GitOperationResult } from '@dwp/contracts';
import { gitKeys } from '../../../api/git';
import { gitKeyPrefix, type GitTarget } from '../../../api/git-target';
import { describeGitError, type GitFailure } from '../git-model';
import { resultLeftBusy } from './advanced-model';

export type AdvancedRunOptions = {
  /** Return true when the caller shows this failure itself. */
  onError?: (error: unknown) => boolean;
};

/** Refreshes everything of one repository (state, graph, stash, reflog, conflicts, status...). */
export function useRefreshGit(target: GitTarget) {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: gitKeyPrefix(target) });
    // The legacy project screens key their queries by the bare project id.
    if (target.kind === 'project') {
      await queryClient.invalidateQueries({ queryKey: gitKeys.project(target.id) });
    }
  }, [queryClient, target]);
}

/**
 * Runs one safe Git write, then refreshes the whole repository so the repository-state banner,
 * graph and lists all reflect the new state. The last result and failure stay for the screen to
 * show; nothing retries. A write that stopped on conflicts is reported as a failure carrying the
 * repository state (the banner already offers the way out).
 */
export function useAdvancedAction(target: GitTarget) {
  const refresh = useRefreshGit(target);
  const [result, setResult] = useState<GitOperationResult | null>(null);
  const [failure, setFailure] = useState<GitFailure | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const run = useCallback(
    async (
      label: string,
      fn: () => Promise<GitOperationResult>,
      options: AdvancedRunOptions = {},
    ) => {
      setPending(label);
      setFailure(null);
      try {
        const done = await fn();
        setResult(done);
        await refresh();
        return done;
      } catch (error) {
        setResult(null);
        if (!options.onError?.(error)) setFailure(describeGitError(error));
        // A write that failed may still have changed the repository (stopped mid-way).
        await refresh();
        return null;
      } finally {
        setPending(null);
      }
    },
    [refresh],
  );

  const complete = useCallback(
    async (done: GitOperationResult) => {
      setFailure(null);
      setResult(done);
      await refresh();
    },
    [refresh],
  );

  const fail = useCallback(
    async (error: unknown) => {
      setResult(null);
      setFailure(describeGitError(error));
      await refresh();
    },
    [refresh],
  );

  return {
    run,
    complete,
    fail,
    refresh,
    result,
    failure,
    pending,
    busy: pending !== null,
    left: result ? resultLeftBusy(result) : false,
    clear: () => {
      setResult(null);
      setFailure(null);
    },
  };
}

export type AdvancedActions = ReturnType<typeof useAdvancedAction>;
