import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDetailDto, WorkspaceGraphValidationDto } from '@dwp/contracts';
import {
  getWorkspace,
  replaceWorkspaceGraph,
  validateWorkspaceGraph,
  workspaceKeys,
} from '../../../../api/workspaces';
import { errorDomainCode } from '../../../environments/env-model';
import { describeWorkspaceError, type WorkspaceFailure } from '../../workspace-model';
import { toReplaceRequest, toValidateRequest, type Draft } from './edit-model';

/** Pause after the last change before the server checks the graph. */
export const VALIDATE_DEBOUNCE_MS = 500;

export type GraphSave = {
  /** The server's verdict on the draft as it is now (null before the first check). */
  validation: WorkspaceGraphValidationDto | null;
  checking: boolean;
  saving: boolean;
  error: WorkspaceFailure | null;
  /** The server holds a newer graph than the one this draft started from (409 stale). */
  stale: boolean;
  /** Validates, then saves with `baseRevision`; `overwrite` saves over whatever is there now. */
  save: (options?: { overwrite?: boolean }) => Promise<boolean>;
  markStale: (value: boolean) => void;
  clearError: () => void;
};

/**
 * Checks the draft on the server while it is edited (`POST /graph/validate`, debounced) and
 * saves it (`PUT /graph`) after one more check. A 409 `WORKSPACE_GRAPH_STALE` keeps the draft and
 * asks what to do; any other failure is described for the user. Never touches the draft itself.
 */
export function useGraphSave(input: {
  workspaceId: string;
  draft: Draft;
  /** Draft differs from the saved graph. */
  dirty: boolean;
  /** Edit mode is open and no run blocks saving. */
  enabled: boolean;
  baseRevision: number;
  nameOf: (id: string) => string;
  onSaved: (detail: WorkspaceDetailDto) => void;
}): GraphSave {
  const { workspaceId, draft, dirty, enabled, baseRevision } = input;
  const queryClient = useQueryClient();
  const [validation, setValidation] = useState<WorkspaceGraphValidationDto | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<WorkspaceFailure | null>(null);
  const [stale, setStale] = useState(false);
  const latest = useRef(input);
  latest.current = input;
  const seq = useRef(0);

  useEffect(() => {
    seq.current += 1;
    const mine = seq.current;
    if (!enabled || !dirty) {
      setValidation(null);
      setChecking(false);
      return undefined;
    }
    setChecking(true);
    const timer = setTimeout(() => {
      validateWorkspaceGraph(workspaceId, toValidateRequest(draft))
        .then((result) => {
          if (seq.current === mine) setValidation(result);
        })
        .catch(() => {
          if (seq.current === mine) setValidation(null);
        })
        .finally(() => {
          if (seq.current === mine) setChecking(false);
        });
    }, VALIDATE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [workspaceId, draft, dirty, enabled]);

  // A new graph from the server (reload, save) starts clean.
  useEffect(() => {
    if (!dirty) {
      setStale(false);
      setError(null);
    }
  }, [dirty, baseRevision]);

  const save = useCallback(
    async (options?: { overwrite?: boolean }): Promise<boolean> => {
      const current = latest.current;
      setSaving(true);
      setError(null);
      try {
        const verdict = await validateWorkspaceGraph(
          current.workspaceId,
          toValidateRequest(current.draft),
        );
        setValidation(verdict);
        if (!verdict.valid) return false;
        const revision = options?.overwrite
          ? (await getWorkspace(current.workspaceId)).workspace.graphRevision
          : current.baseRevision;
        const detail = await replaceWorkspaceGraph(
          current.workspaceId,
          toReplaceRequest(current.draft, revision),
        );
        setStale(false);
        queryClient.setQueryData(workspaceKeys.detail(current.workspaceId), detail);
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
        current.onSaved(detail);
        return true;
      } catch (failure) {
        if (errorDomainCode(failure) === 'WORKSPACE_GRAPH_STALE') {
          setStale(true);
          // Fetch the newer graph so the List tab and the revision are current; the draft stays.
          void queryClient.invalidateQueries({
            queryKey: workspaceKeys.detail(current.workspaceId),
          });
        } else {
          setError(describeWorkspaceError(failure, current.nameOf));
        }
        return false;
      } finally {
        setSaving(false);
      }
    },
    [queryClient],
  );

  return {
    validation,
    checking,
    saving,
    error,
    stale,
    save,
    markStale: setStale,
    clearError: () => setError(null),
  };
}
