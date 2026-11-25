import type { RealtimeEnvelope } from '@dwp/contracts';

type RealtimeListener = (event: RealtimeEnvelope) => void;

export interface RealtimeHubOptions {
  retainedEventsPerTopic?: number;
}

export interface RealtimeResumeResult {
  events: RealtimeEnvelope[];
  snapshotRequired: boolean;
}

export class RealtimeHub {
  private readonly retainedEventsPerTopic: number;
  private readonly eventsByTopic = new Map<string, RealtimeEnvelope[]>();
  private readonly sequenceByTopic = new Map<string, number>();
  private readonly listenersByTopic = new Map<string, Set<RealtimeListener>>();

  constructor(options: RealtimeHubOptions = {}) {
    this.retainedEventsPerTopic = options.retainedEventsPerTopic ?? 500;
    if (!Number.isInteger(this.retainedEventsPerTopic) || this.retainedEventsPerTopic < 1) {
      throw new RangeError('retainedEventsPerTopic must be a positive integer.');
    }
  }

  publish(topic: string, type: string, data: unknown): RealtimeEnvelope {
    const seq = (this.sequenceByTopic.get(topic) ?? 0) + 1;
    this.sequenceByTopic.set(topic, seq);

    const event: RealtimeEnvelope = {
      v: 1,
      seq,
      ts: Date.now(),
      topic,
      type,
      data,
    };

    const events = this.eventsByTopic.get(topic) ?? [];
    events.push(event);
    if (events.length > this.retainedEventsPerTopic) {
      events.splice(0, events.length - this.retainedEventsPerTopic);
    }
    this.eventsByTopic.set(topic, events);

    for (const listener of this.listenersByTopic.get(topic) ?? []) {
      listener(event);
    }
    return event;
  }

  resume(topic: string, afterSeq: number): RealtimeResumeResult {
    if (!Number.isInteger(afterSeq) || afterSeq < 0) {
      throw new RangeError('afterSeq must be a non-negative integer.');
    }

    const events = this.eventsByTopic.get(topic) ?? [];
    const latestSeq = this.sequenceByTopic.get(topic) ?? 0;
    if (afterSeq > latestSeq) {
      return { events: [], snapshotRequired: true };
    }
    if (events.length === 0) {
      return { events: [], snapshotRequired: afterSeq > 0 };
    }

    const earliestSeq = events[0]?.seq;
    if (earliestSeq !== undefined && afterSeq < earliestSeq - 1) {
      return { events: [], snapshotRequired: true };
    }

    return {
      events: events.filter((event) => event.seq > afterSeq),
      snapshotRequired: false,
    };
  }

  subscribe(topic: string, listener: RealtimeListener): () => void {
    const listeners = this.listenersByTopic.get(topic) ?? new Set<RealtimeListener>();
    listeners.add(listener);
    this.listenersByTopic.set(topic, listeners);

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this.listenersByTopic.delete(topic);
      }
    };
  }
}
