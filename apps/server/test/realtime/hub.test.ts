import { describe, expect, it } from 'vitest';
import { RealtimeHub } from '../../src/realtime/hub';

describe('RealtimeHub', () => {
  it('sequences events independently for each topic and replays after a cursor', () => {
    const hub = new RealtimeHub({ retainedEventsPerTopic: 4 });

    const first = hub.publish('execution:one', 'execution.state', { state: 'running' });
    hub.publish('execution:two', 'execution.state', { state: 'queued' });
    const second = hub.publish('execution:one', 'execution.output', { channel: 'stdout' });

    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(hub.resume('execution:one', 1)).toEqual({
      events: [second],
      snapshotRequired: false,
    });
  });

  it('requests a snapshot when the requested sequence has expired', () => {
    const hub = new RealtimeHub({ retainedEventsPerTopic: 2 });
    hub.publish('system', 'process.update', { id: 'one' });
    hub.publish('system', 'process.update', { id: 'two' });
    hub.publish('system', 'process.update', { id: 'three' });

    expect(hub.resume('system', 0)).toEqual({
      events: [],
      snapshotRequired: true,
    });
  });

  it('notifies current subscribers with the published envelope', () => {
    const hub = new RealtimeHub();
    const received: unknown[] = [];
    const unsubscribe = hub.subscribe('notifications', (event) => received.push(event));

    const event = hub.publish('notifications', 'notification', { title: 'Build failed' });
    unsubscribe();
    hub.publish('notifications', 'notification', { title: 'Ignored after unsubscribe' });

    expect(received).toEqual([event]);
  });
});
