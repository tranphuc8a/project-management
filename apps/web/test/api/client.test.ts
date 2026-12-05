import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiRequest } from '../../src/api/client';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function apiError(code: string, message: string, details?: Record<string, unknown>) {
  return { error: { code, message, requestId: 'req-1', ...(details ? { details } : {}) } };
}

describe('apiRequest', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('bootstraps a local session once after 401 and retries the request', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, apiError('UNAUTHORIZED', 'A local session is required.')))
      .mockResolvedValueOnce(json(201, { data: { authenticated: true } }))
      .mockResolvedValueOnce(json(200, { data: [{ id: 'p1' }], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiRequest<{ data: unknown[] }>('/projects');

    expect(result.data).toEqual([{ id: 'p1' }]);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/api/v1/projects',
      '/api/v1/session',
      '/api/v1/projects',
    ]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'POST' });
  });

  it('does not loop when the retried request is still unauthorized', async () => {
    const unauthorized = () => json(401, apiError('UNAUTHORIZED', 'A local session is required.'));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(json(201, { data: { authenticated: true } }))
      .mockResolvedValueOnce(unauthorized());
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/projects')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('preserves structured 400/403 errors without bootstrapping a session', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json(400, apiError('VALIDATION_FAILED', 'Invalid request.', { field: 'path' })),
      )
      .mockResolvedValueOnce(json(403, apiError('PATH_NOT_ALLOWED', 'Path is not allowed.')));
    vi.stubGlobal('fetch', fetchMock);

    const validation = await apiRequest('/projects/detect', {
      method: 'POST',
      body: JSON.stringify({ path: '' }),
    }).catch((error: unknown) => error);
    expect(validation).toBeInstanceOf(ApiClientError);
    expect(validation).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      message: 'Invalid request.',
      details: { field: 'path' },
      requestId: 'req-1',
    });

    await expect(apiRequest('/projects/detect', { method: 'POST' })).rejects.toMatchObject({
      status: 403,
      code: 'PATH_NOT_ALLOWED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends JSON content type for bodies and resolves undefined for 204', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiRequest('/projects/p1', {
      method: 'DELETE',
      body: JSON.stringify({ confirm: true }),
    });

    expect(result).toBeUndefined();
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(init?.credentials).toBe('same-origin');
  });

  it('wraps non-JSON failures in a typed error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('Bad gateway', { status: 502 })),
    );
    await expect(apiRequest('/projects')).rejects.toMatchObject({
      status: 502,
      code: 'INTERNAL_ERROR',
    });
  });

  it('ensureSession creates the session once and is a no-op after an authenticated response', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(201, { data: { authenticated: true } }));
    vi.stubGlobal('fetch', fetchMock);
    // Fresh module state: earlier tests in this file already marked the session as known.
    vi.resetModules();
    const { ensureSession } = await import('../../src/api/client');
    await ensureSession();
    await ensureSession();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/v1/session');
  });
});
