import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../src/api/client', async (original) => ({
  ...(await original<typeof import('../../src/api/client')>()),
  apiRequest: request,
}));

import { runActionInTerminal } from '../../src/api/executions';
import { parseFeatures } from '../../src/api/features';
import { runRequestFor, SEQUENTIAL_GROUP_KEY } from '../../src/screens/actions/ActionsPanel';

beforeEach(() => request.mockReset());

describe('Run in Terminal request', () => {
  it('runRequestFor adds tty only when asked and keeps the run mode', () => {
    expect(runRequestFor('concurrent')).toEqual({ mode: 'concurrent' });
    expect(runRequestFor('concurrent', true)).toEqual({ mode: 'concurrent', tty: true });
    expect(runRequestFor('sequential', true)).toEqual({
      mode: 'sequential',
      groupKey: SEQUENTIAL_GROUP_KEY,
      tty: true,
    });
  });

  it('runActionInTerminal posts tty:true to the action run endpoint', async () => {
    request.mockResolvedValue({ data: { id: 'e1' } });
    await expect(runActionInTerminal('a/1', { mode: 'concurrent' })).resolves.toEqual({ id: 'e1' });
    expect(request).toHaveBeenCalledWith('/actions/a%2F1/run', {
      method: 'POST',
      body: JSON.stringify({ mode: 'concurrent', tty: true }),
    });
  });

  it('the capability comes from /health features', () => {
    expect(parseFeatures({ data: { features: ['executions.tty'] } }).has('executions.tty')).toBe(
      true,
    );
    expect(parseFeatures({ data: { features: [] } }).has('executions.tty')).toBe(false);
    expect(parseFeatures({ data: {} }).has('executions.tty')).toBe(false);
  });
});
