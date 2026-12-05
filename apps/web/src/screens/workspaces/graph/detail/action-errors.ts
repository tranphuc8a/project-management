import type { WorkspaceRunOperationDto } from '@dwp/contracts';
import {
  describeError,
  errorCodeOf,
  translate,
  translateDynamic,
  type PlainKey,
} from '../../../../i18n';
import { memberStateDisplay } from '../../workspace-model';
import { classifyActionError, type ActionErrorKind } from './node-actions';

// Wording of a failed node action: the server's `details.errorCode` through the `err.*` dictionary
// (scope `wsnode` first), with the state the node was in and what it would have allowed.

export type ActionFailure = {
  code: string | null;
  kind: ActionErrorKind;
  title: string;
  description: string;
};

const ACTION_LABELS: Record<string, PlainKey> = {
  retry: 'wsdag.action.cmd.retry',
  retry_now: 'wsdag.action.cmd.retry_now',
  skip: 'wsdag.action.cmd.skip',
  cancel: 'wsdag.action.cmd.cancel',
  mark_success: 'wsdag.action.cmd.mark_success',
};

/** "Thử ngay, Bỏ qua node" for the `allowed` list of a 409; empty reads as "nothing". */
export function allowedActionsText(allowed: unknown): string {
  const names = Array.isArray(allowed)
    ? allowed.filter((item): item is string => typeof item === 'string')
    : [];
  if (names.length === 0) return translate('wsdag.action.allowedNone');
  return names
    .map((name) => (ACTION_LABELS[name] ? translateDynamic(ACTION_LABELS[name]) : name))
    .join(', ');
}

function stateText(state: unknown): string {
  return typeof state === 'string'
    ? memberStateDisplay(state as Parameters<typeof memberStateDisplay>[0]).label
    : translate('wsdag.action.stateUnknown');
}

export function describeNodeActionError(error: unknown): ActionFailure {
  const view = describeError(error, {
    scope: 'wsnode',
    byStatus: { 404: { title: 'ws.err.gone.title', description: 'ws.err.gone.desc' } },
    params: (info) => ({
      state: stateText(info.state),
      allowed: allowedActionsText(info.allowed),
      operation: translate(
        (info.operation as WorkspaceRunOperationDto | undefined) === 'stop'
          ? 'ws.err.busy.stop'
          : 'ws.err.busy.start',
      ),
      listPrefix: '',
    }),
  });
  return {
    code: view.code,
    kind: classifyActionError(view.status, view.code ?? errorCodeOf(error) ?? null),
    title: view.title,
    description: view.description,
  };
}
