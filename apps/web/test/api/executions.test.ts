import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelExecution,
  deleteAction,
  executionLogUrl,
  getExecutionOutput,
  listExecutions,
  rerunExecution,
  runAction,
  toQueryString,
  updateAction,
} from '../../src/api/executions';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('executions api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('builds query strings from defined values only', () => {
    expect(toQueryString({})).toBe('');
    expect(toQueryString({ a: 1, b: undefined, c: '', d: 'x y' })).toBe('?a=1&d=x+y');
  });

  it('lists with filters and pagination', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(200, { data: [], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);
    await listExecutions({ projectId: 'p1', state: 'timed_out', limit: 20, offset: 40 });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/api/v1/executions?projectId=p1&state=timed_out&limit=20&offset=40',
    );
  });

  it('reads output after a cursor and returns the unwrapped payload', async () => {
    const payload = { entries: [], truncated: false, lastSeq: 7 };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, { data: payload }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getExecutionOutput('e/1', { afterSeq: 7, limit: 500 })).resolves.toEqual(payload);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/api/v1/executions/e%2F1/output?afterSeq=7&limit=500',
    );
  });

  it('run sends the optional body and returns the queued execution', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()

      .mockImplementation(() =>
        Promise.resolve(json(202, { data: { id: 'e1', state: 'queued' } })),
      );
    vi.stubGlobal('fetch', fetchMock);
    await expect(runAction('a1', { mode: 'sequential', groupKey: 'g' })).resolves.toMatchObject({
      id: 'e1',
      state: 'queued',
    });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ mode: 'sequential', groupKey: 'g' });
    await runAction('a1');
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBeUndefined();
  });

  it('uses the documented verbs and paths', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => {
      return Promise.resolve(json(200, { data: {} }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await cancelExecution('e1');
    await rerunExecution('e1');
    await updateAction('a1', { name: 'X' });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deleteAction('a1');
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'POST /api/v1/executions/e1/cancel',
      'POST /api/v1/executions/e1/rerun',
      'PATCH /api/v1/actions/a1',
      'DELETE /api/v1/actions/a1',
    ]);
  });

  it('exposes the log download link', () => {
    expect(executionLogUrl('e 1')).toBe('/api/v1/executions/e%201/log');
  });
});
