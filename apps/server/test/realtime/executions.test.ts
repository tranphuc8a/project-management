import type { RealtimeEnvelope } from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAllowedTopic } from '../../src/realtime/routes';
import { createApiFixture, LONG_RUNNING_SCRIPT, type ApiFixture } from '../helpers/api-fixture';

describe('execution realtime events', () => {
  let fixture: ApiFixture;

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  function collect(topic: string): RealtimeEnvelope[] {
    const events: RealtimeEnvelope[] = [];
    fixture.server.realtimeHub.subscribe(topic, (event) => events.push(event));
    return events;
  }

  async function run(actionId: string): Promise<string> {
    const response = await fixture.api('POST', `/api/v1/actions/${actionId}/run`);
    expect(response.statusCode).toBe(202);
    return response.json().data.id as string;
  }

  it('publishes state and output on the execution topic with increasing seq', async () => {
    const actionId = await fixture.createAction(
      'chatty',
      "console.log('out-line'); console.error('err-line');",
    );
    const id = await run(actionId);
    await fixture.waitForTerminal(id);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const resumed = fixture.server.realtimeHub.resume(`execution:${id}`, 0);
    expect(resumed.snapshotRequired).toBe(false);
    const events = resumed.events;
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));

    const states = events
      .filter((event) => event.type === 'execution.state')
      .map((event) => (event.data as { execution: { state: string } }).execution.state);
    expect(states[0]).toBe('queued');
    expect(states).toEqual(expect.arrayContaining(['starting', 'running', 'succeeded']));
    expect(states.at(-1)).toBe('succeeded');

    const stateEvent = events.find((event) => event.type === 'execution.state');
    expect(stateEvent?.data).toMatchObject({
      execution: { id, actionId, projectId: fixture.projectId, actionName: 'chatty' },
    });
    expect(JSON.stringify(events)).not.toContain('"environment"');

    const output = events
      .filter((event) => event.type === 'execution.output')
      .flatMap((event) => {
        const data = event.data as {
          executionId: string;
          entries: Array<{ seq: number; stream: string; text: string; at: string }>;
        };
        expect(data.executionId).toBe(id);
        return data.entries;
      });
    expect(
      output
        .filter((e) => e.stream === 'stdout')
        .map((e) => e.text)
        .join(''),
    ).toBe('out-line\n');
    expect(
      output
        .filter((e) => e.stream === 'stderr')
        .map((e) => e.text)
        .join(''),
    ).toBe('err-line\n');
    const seqs = output.map((entry) => entry.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
  });

  it('publishes executions.changed for every state change so clients can refetch', async () => {
    const changes = collect('executions');
    const actionId = await fixture.createAction('quick', "console.log('x')");
    const id = await run(actionId);
    await fixture.waitForTerminal(id);

    expect(changes.every((event) => event.type === 'executions.changed')).toBe(true);
    expect(changes.map((event) => event.seq)).toEqual(changes.map((_, index) => index + 1));
    const states = changes.map((event) => (event.data as { state: string }).state);
    expect(states[0]).toBe('queued');
    expect(states.at(-1)).toBe('succeeded');
    expect(changes[0]?.data).toEqual({ id, projectId: fixture.projectId, state: 'queued' });
  });

  it('can resume a topic after a given seq, and reports cancellation', async () => {
    const changes = collect('executions');
    const actionId = await fixture.createAction('long', LONG_RUNNING_SCRIPT);
    const id = await run(actionId);
    await fixture.api('POST', `/api/v1/executions/${id}/cancel`);

    const hub = fixture.server.realtimeHub;
    const all = hub.resume(`execution:${id}`, 0);
    expect(all.snapshotRequired).toBe(false);
    const lastStateSeq = all.events.filter((e) => e.type === 'execution.state').at(-1);
    expect((lastStateSeq?.data as { execution: { state: string } }).execution.state).toBe(
      'cancelled',
    );

    const afterFirst = hub.resume(`execution:${id}`, 1);
    expect(afterFirst.events.map((event) => event.seq)).toEqual(
      all.events.slice(1).map((event) => event.seq),
    );
    expect(hub.resume(`execution:${id}`, 10_000).snapshotRequired).toBe(true);
    expect(changes.at(-1)?.data).toMatchObject({ id, state: 'cancelled' });
  });

  it('accepts the executions topic and keeps unknown topics rejected', () => {
    expect(isAllowedTopic('executions')).toBe(true);
    expect(isAllowedTopic('execution:abc-123')).toBe(true);
    expect(isAllowedTopic('execution:../x')).toBe(false);
    expect(isAllowedTopic('everything')).toBe(false);
  });
});
