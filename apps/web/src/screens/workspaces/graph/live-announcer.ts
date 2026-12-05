import { translate } from '../../../i18n';
import type { NodeTransition, RunEnd } from './run-store';
import { viewDisplay, type NodeVisualState } from './node-state';

// Text for the two aria-live regions of the canvas (docs/design/15 §5.6): changes of state are
// gathered for a couple of seconds into one polite message ("2 nodes changed: api running; ..."),
// while a node failure and the end of a run are announced at once (assertive). Countdown ticks
// are never announced: only the transitions around them.

export type Announcement = { polite: string | null; assertive: string | null };

export const POLITE_INTERVAL_MS = 2000;
const MAX_ITEMS = 5;

type Timers = {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type AnnouncerOptions = {
  nameOf: (memberId: string) => string;
  emit: (announcement: Announcement) => void;
  intervalMs?: number;
  timers?: Timers;
};

export class TransitionAnnouncer {
  private pending = new Map<string, NodeVisualState>();
  private handle: unknown = null;
  private readonly options: AnnouncerOptions;

  constructor(options: AnnouncerOptions) {
    this.options = options;
  }

  push(transitions: readonly NodeTransition[]): void {
    const failures: string[] = [];
    for (const transition of transitions) {
      if (transition.to === 'failed' && !transition.tolerated) {
        failures.push(this.options.nameOf(transition.memberId));
        this.pending.delete(transition.memberId);
        continue;
      }
      // Keep the member's place in the queue but its newest state.
      this.pending.set(transition.memberId, transition.to);
    }
    if (failures.length > 0) {
      this.options.emit({
        polite: null,
        assertive: translate('wsdag.live.failed', { names: failures.join(', ') }),
      });
    }
    if (this.pending.size > 0 && this.handle === null) {
      const timers = this.options.timers ?? realTimers;
      this.handle = timers.set(() => {
        this.handle = null;
        this.flush();
      }, this.options.intervalMs ?? POLITE_INTERVAL_MS);
    }
  }

  runEnded(end: RunEnd, statusLabel: string): void {
    this.options.emit({
      polite: null,
      assertive: translate('wsdag.live.runEnded', { status: statusLabel }),
    });
    void end;
  }

  flush(): void {
    if (this.pending.size === 0) return;
    const entries = [...this.pending.entries()];
    this.pending = new Map();
    const shown = entries.slice(0, MAX_ITEMS).map(([id, state]) =>
      translate('wsdag.live.item', {
        name: this.options.nameOf(id),
        state: viewDisplay(state).label,
      }),
    );
    let text = translate('wsdag.live.changed', {
      n: entries.length,
      items: shown.join('; '),
    });
    if (entries.length > MAX_ITEMS) {
      text += ` ${translate('wsdag.live.more', { n: entries.length - MAX_ITEMS })}`;
    }
    this.options.emit({ polite: text, assertive: null });
  }

  dispose(): void {
    if (this.handle !== null) (this.options.timers ?? realTimers).clear(this.handle);
    this.handle = null;
    this.pending = new Map();
  }
}
