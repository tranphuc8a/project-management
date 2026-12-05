import type { ApiErrorCode, ApiErrorResponse } from '@dwp/contracts';
import { translate } from '../i18n/translate';

const API_BASE = '/api/v1';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

let sessionBootstrap: Promise<void> | null = null;
/** True once this page load has seen an authenticated response or created a session. */
let sessionKnown = false;

/**
 * Makes sure the local session cookie exists before a request that cannot be retried after a 401
 * (the WebSocket upgrade). REST calls recover from a 401 by themselves.
 */
export async function ensureSession(): Promise<void> {
  if (sessionKnown) return;
  await bootstrapSession();
}

/** Creates the local session cookie; concurrent callers share one in-flight request. */
function bootstrapSession(): Promise<void> {
  sessionBootstrap ??= fetch(`${API_BASE}/session`, {
    method: 'POST',
    credentials: 'same-origin',
  })
    .then((response) => {
      if (!response.ok) {
        throw new ApiClientError(response.status, 'UNAUTHORIZED', translate('api.sessionFailed'));
      }
      sessionKnown = true;
    })
    .finally(() => {
      sessionBootstrap = null;
    });
  return sessionBootstrap;
}

function send(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && init.body !== null && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  return fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'same-origin' });
}

async function toError(response: Response): Promise<ApiClientError> {
  try {
    const body = (await response.json()) as Partial<ApiErrorResponse>;
    if (body.error) {
      return new ApiClientError(
        response.status,
        body.error.code,
        body.error.message,
        body.error.details,
        body.error.requestId,
      );
    }
  } catch {
    // fall through to the generic error
  }
  return new ApiClientError(
    response.status,
    'INTERNAL_ERROR',
    translate('api.requestFailed', { status: response.status }),
  );
}

/**
 * Same-origin JSON request. A 401 bootstraps the local session once and retries once;
 * every other non-2xx status is surfaced as an `ApiClientError`.
 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response = await send(path, init);
  if (response.status === 401) {
    await bootstrapSession();
    response = await send(path, init);
  }
  if (response.status !== 401) sessionKnown = true;
  if (!response.ok) throw await toError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
