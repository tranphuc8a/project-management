import { describe, expect, it } from 'vitest';
import { singleFlightLatest, yieldToEventLoop } from '../src/scheduling';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('singleFlightLatest', () => {
  it('runs once for a lone caller', async () => {
    let runs = 0;
    const call = singleFlightLatest(async () => ++runs);
    expect(await call()).toBe(1);
    expect(await call()).toBe(2);
  });

  it('shares one trailing run between callers that arrive during a run', async () => {
    const gates = [deferred<void>(), deferred<void>()];
    let started = 0;
    const call = singleFlightLatest(async () => {
      const index = started++;
      await gates[index]?.promise;
      return index;
    });
    const first = call();
    const second = call();
    const third = call();
    expect(started).toBe(1);
    gates[0]?.resolve();
    expect(await first).toBe(0);
    // The late callers never get the run that began before they asked.
    await yieldToEventLoop();
    expect(started).toBe(2);
    gates[1]?.resolve();
    expect(await second).toBe(1);
    expect(await third).toBe(1);
    expect(started).toBe(2);
  });

  it('keeps serving after a failed run', async () => {
    let runs = 0;
    const gate = deferred<void>();
    const call = singleFlightLatest(async () => {
      runs += 1;
      if (runs === 1) {
        await gate.promise;
        throw new Error('boom');
      }
      return runs;
    });
    const failing = call();
    const trailing = call();
    gate.resolve();
    await expect(failing).rejects.toThrow('boom');
    expect(await trailing).toBe(2);
    expect(await call()).toBe(3);
  });
});

describe('yieldToEventLoop', () => {
  it('lets a queued timer-free callback run first', async () => {
    const order: string[] = [];
    setImmediate(() => order.push('immediate'));
    await yieldToEventLoop();
    order.push('after-yield');
    expect(order).toEqual(['immediate', 'after-yield']);
  });
});
