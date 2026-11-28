import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkPort,
  createPortBinding,
  deletePortBinding,
  listPortBindings,
  listPorts,
  preflightPort,
  suggestPorts,
  updatePortBinding,
} from '../../src/api/ports';
import { getProcess, listProcesses, stopProcess } from '../../src/api/processes';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stub(response: Response | (() => Response) = json(200, { data: {} })) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(typeof response === 'function' ? response() : response.clone()),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const call = (fetchMock: ReturnType<typeof stub>, index = 0) => ({
  url: String(fetchMock.mock.calls[index]?.[0]),
  init: fetchMock.mock.calls[index]?.[1],
});

describe('processes api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists with scope, query and limit and unwraps the payload', async () => {
    const payload = { processes: [], truncated: false };
    const fetchMock = stub(json(200, { data: payload }));
    await expect(listProcesses({ scope: 'all', query: ' node ', limit: 500 })).resolves.toEqual(
      payload,
    );
    expect(call(fetchMock).url).toBe('/api/v1/processes?scope=all&query=node&limit=500');
    await listProcesses();
    expect(call(fetchMock, 1).url).toBe('/api/v1/processes');
  });

  it('reads one process and posts the stop body as given', async () => {
    const fetchMock = stub();
    await getProcess(4242);
    expect(call(fetchMock).url).toBe('/api/v1/processes/4242');
    await stopProcess(4242, { acknowledged: true, expectedStartTicks: 99 });
    const stop = call(fetchMock, 1);
    expect(stop.url).toBe('/api/v1/processes/4242/stop');
    expect(stop.init?.method).toBe('POST');
    expect(JSON.parse(String(stop.init?.body))).toEqual({
      acknowledged: true,
      expectedStartTicks: 99,
    });
  });
});

describe('ports api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the documented verbs and paths', async () => {
    const fetchMock = stub();
    await listPorts(' 30 ');
    await checkPort(3000);
    await suggestPorts(3000, 3);
    await preflightPort({ actionId: 'a/1', port: 3001 });
    await listPortBindings({ projectId: 'p1', port: 3000 });
    await createPortBinding({ projectId: 'p1', actionId: null, port: 3000 });
    await updatePortBinding('b/1', { port: 3002 });
    const urls = fetchMock.mock.calls.map(
      (entry) => `${entry[1]?.method ?? 'GET'} ${String(entry[0])}`,
    );
    expect(urls).toEqual([
      'GET /api/v1/ports?query=30',
      'GET /api/v1/ports/3000',
      'GET /api/v1/ports/3000/suggest?count=3',
      'POST /api/v1/ports/preflight',
      'GET /api/v1/ports/bindings?projectId=p1&port=3000',
      'POST /api/v1/ports/bindings',
      'PATCH /api/v1/ports/bindings/b%2F1',
    ]);
    expect(JSON.parse(String(call(fetchMock, 3).init?.body))).toEqual({
      actionId: 'a/1',
      port: 3001,
    });
  });

  it('deletes a binding and tolerates a 204', async () => {
    const fetchMock = stub(new Response(null, { status: 204 }));
    await expect(deletePortBinding('b1')).resolves.toBeUndefined();
    expect(call(fetchMock).init?.method).toBe('DELETE');
  });
});
