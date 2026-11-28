import { StatusTag } from '../../design-system';
import type { StateDisplay } from './workspace-model';

/** A state as text + icon (never color alone), using the shared status tokens. */
export function StateBadge({ display, detail }: { display: StateDisplay; detail?: string }) {
  return (
    <StatusTag
      kind={display.kind}
      state={display.state}
      label={display.label}
      {...(detail ? { detail } : {})}
    />
  );
}
