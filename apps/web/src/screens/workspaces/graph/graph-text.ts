import type { DagEdgeCondition } from '@dwp/contracts';
import { translate } from '../../../i18n';
import { isMovingState, viewDisplay, type NodeView } from './node-state';

// Words of the canvas: condition names, the sentences screen readers get for a node and an edge.

export function conditionLabel(condition: DagEdgeCondition): string {
  switch (condition) {
    case 'on_ready':
      return translate('wsdag.edge.cond.on_ready');
    case 'on_success':
      return translate('wsdag.edge.cond.on_success');
    case 'on_complete':
      return translate('wsdag.edge.cond.on_complete');
    case 'on_failure':
      return translate('wsdag.edge.cond.on_failure');
  }
}

export function conditionHint(condition: DagEdgeCondition): string {
  switch (condition) {
    case 'on_ready':
      return translate('wsdag.edge.hint.on_ready');
    case 'on_success':
      return translate('wsdag.edge.hint.on_success');
    case 'on_complete':
      return translate('wsdag.edge.hint.on_complete');
    case 'on_failure':
      return translate('wsdag.edge.hint.on_failure');
  }
}

/** Text drawn on the edge; the default condition has no chip (most edges: nothing to read). */
export function edgeChipText(condition: DagEdgeCondition): string | null {
  switch (condition) {
    case 'on_ready':
      return null;
    case 'on_success':
      return translate('wsdag.edge.chip.on_success');
    case 'on_complete':
      return translate('wsdag.edge.chip.on_complete');
    case 'on_failure':
      return translate('wsdag.edge.chip.on_failure');
  }
}

const list = (names: readonly string[]): string =>
  names.length > 0 ? names.join(', ') : translate('wsdag.a11y.none');

/** "api · Run. Trạng thái: đang chạy, lần thử 2 trên 3. Phụ thuộc vào: ... Được dùng bởi: ..." */
export function nodeAriaLabel(input: {
  name: string;
  view: NodeView;
  dependsOn: readonly string[];
  dependents: readonly string[];
  critical: boolean;
  enabled: boolean;
}): string {
  const { view } = input;
  const parts = [translate('wsdag.a11y.state', { state: viewDisplay(view.state).label })];
  if (view.maxAttempts > 1 && view.attempt > 0) {
    parts.push(translate('wsdag.a11y.attempt', { n: view.attempt, max: view.maxAttempts }));
  }
  if (view.tolerated) parts.push(translate('wsdag.a11y.tolerated'));
  if (!input.enabled) parts.push(translate('wsdag.a11y.disabled'));
  if (input.critical) parts.push(translate('wsdag.a11y.critical'));
  return translate('wsdag.a11y.node', {
    name: input.name,
    state: parts.join(', '),
    deps: list(input.dependsOn),
    users: list(input.dependents),
  });
}

/** "web phụ thuộc api, điều kiện: khi sẵn sàng". */
export function edgeAriaLabel(input: {
  dependent: string;
  dependency: string;
  condition: DagEdgeCondition;
  critical: boolean;
}): string {
  const base = translate('wsdag.a11y.edge', {
    dependent: input.dependent,
    dependency: input.dependency,
    condition: conditionLabel(input.condition),
  });
  return input.critical ? `${base} ${translate('wsdag.a11y.edgeCritical')}` : base;
}

/** Whether a node's card shows a ticking clock or countdown (so the card owns a timer). */
export function showsClock(view: Pick<NodeView, 'state'>): boolean {
  return isMovingState(view.state);
}
