import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { GitOperationResult } from '@dwp/contracts';
import { gitKeys, toGitTarget, type GitOwner } from '../../api/git';
import { describeGitError, type GitFailure } from './git-model';

export type GitRunOptions = {
  /** Return true when the caller shows this failure itself (for example a dirty checkout). */
  onError?: (error: unknown) => boolean;
};

/**
 * Runs one safe Git operation, then refreshes everything of the repository (status, diffs,
 * history, branches, remotes, tags, state). The last result and failure are kept for the screen to
 * show; nothing retries.
 */
export function useGitAction(owner: GitOwner) {
  const queryClient = useQueryClient();
  const { kind, id } = toGitTarget(owner);
  const [result, setResult] = useState<GitOperationResult | null>(null);
  const [failure, setFailure] = useState<GitFailure | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: gitKeys.target({ kind, id }) }),
    [queryClient, kind, id],
  );

  const run = useCallback(
    async (label: string, fn: () => Promise<GitOperationResult>, options: GitRunOptions = {}) => {
      setPending(label);
      setFailure(null);
      try {
        const done = await fn();
        setResult(done);
        await refresh();
        return true;
      } catch (error) {
        setResult(null);
        if (!options.onError?.(error)) setFailure(describeGitError(error));
        return false;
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

  return {
    run,
    complete,
    refresh,
    result,
    failure,
    pending,
    busy: pending !== null,
    clear: () => {
      setResult(null);
      setFailure(null);
    },
  };
}

export type GitActions = ReturnType<typeof useGitAction>;
