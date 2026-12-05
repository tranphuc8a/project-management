import { translate, type PlainKey } from '../../../../i18n';
import type { CommandItem, DisabledReason, NodeCommand, RunCommand } from './node-actions';

// Names of the commands and of the reasons that switch one off, plus the grouping of the menu.

const LABELS: Record<NodeCommand, PlainKey> = {
  run: 'wsdag.action.cmd.run',
  run_with_dependencies: 'wsdag.action.cmd.run_with_dependencies',
  run_with_dependents: 'wsdag.action.cmd.run_with_dependents',
  retry: 'wsdag.action.cmd.retry',
  retry_now: 'wsdag.action.cmd.retry_now',
  retry_branch: 'wsdag.action.cmd.retry_branch',
  cancel: 'wsdag.action.cmd.cancel',
  skip: 'wsdag.action.cmd.skip',
  mark_success: 'wsdag.action.cmd.mark_success',
  stop_member: 'wsdag.action.cmd.stop_member',
  open_output: 'wsdag.action.cmd.open_output',
  open_terminal: 'wsdag.action.cmd.open_terminal',
  open_project: 'wsdag.action.cmd.open_project',
  copy_id: 'wsdag.action.cmd.copy_id',
};

export function commandLabel(item: Pick<CommandItem, 'command' | 'again'>): string {
  if (item.command === 'run' && item.again) return translate('wsdag.action.cmd.rerun');
  return translate(LABELS[item.command]);
}

const REASONS: Record<DisabledReason, PlainKey> = {
  busy: 'wsdag.action.disabled.busy',
  oldRun: 'wsdag.action.disabled.oldRun',
  cancelled: 'wsdag.action.disabled.cancelled',
  noAction: 'wsdag.action.disabled.noAction',
  runActive: 'wsdag.action.disabled.runActive',
};

export function disabledText(reason: DisabledReason): string {
  return translate(REASONS[reason]);
}

/** Toast after a command went through. */
export function doneText(command: NodeCommand | RunCommand, name: string): string {
  switch (command) {
    case 'run':
    case 'run_with_dependencies':
    case 'run_with_dependents':
      return translate('wsdag.action.done.run', { name });
    case 'retry':
    case 'retry_now':
      return translate('wsdag.action.done.retry', { name });
    case 'retry_branch':
      return translate('wsdag.action.done.retry_branch', { name });
    case 'cancel':
      return translate('wsdag.action.done.cancel', { name });
    case 'skip':
      return translate('wsdag.action.done.skip', { name });
    case 'mark_success':
      return translate('wsdag.action.done.mark_success', { name });
    case 'stop_member':
      return translate('wsdag.action.done.stop_member', { name });
    case 'retry_failed':
      return translate('wsdag.action.done.retry_failed');
    case 'retry_all':
      return translate('wsdag.action.done.retry_all');
    case 'cancel_run':
      return translate('wsdag.action.done.cancel_run');
    case 'copy_id':
      return translate('wsdag.action.done.copy_id');
    default:
      return '';
  }
}

/** Menu sections: run, recover, stop, go to (a separator sits between two sections). */
export function commandGroup(command: NodeCommand): number {
  switch (command) {
    case 'run':
    case 'run_with_dependencies':
    case 'run_with_dependents':
      return 0;
    case 'retry':
    case 'retry_now':
    case 'retry_branch':
    case 'cancel':
    case 'skip':
    case 'mark_success':
      return 1;
    case 'stop_member':
      return 2;
    default:
      return 3;
  }
}
