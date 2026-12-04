import { ApiClientError } from '../api/client';
import { hasMessageKey, translateDynamic } from './translate';
import type { MessageParams, PlainKey } from './types';

/**
 * One place that turns an API failure into text. The server sends a stable `details.errorCode`
 * (docs/04-api-contract.md "Mã lỗi miền"); the dictionary holds the wording under
 *
 *   err.<CODE>.title   short headline
 *   err.<CODE>.desc    what to do (optional: without it the server message is shown)
 *
 * and, when the same code reads differently on one screen, under `err.<scope>.<CODE>.*` (the
 * caller passes `scope`). Placeholders `{name}` are filled from `details` (strings, numbers and
 * lists of them, lists joined by ", ") plus `{message}` (the server's own text).
 *
 * A failure the table does not know is never hidden: the original server message is shown under
 * the label "Nội dung từ máy chủ" (`errors.serverContent`).
 */
export type ErrorView = {
  /** `details.errorCode` when the server sent one. */
  code: string | null;
  title: string;
  description: string;
  /** True when the wording came from the dictionary (a code or status the caller knows). */
  known: boolean;
  status: number | null;
  requestId: string | null;
  /** The server message as received (English), for logs and "technical details". */
  serverMessage: string | null;
};

export type DescribeErrorOptions = {
  /** `err.<scope>.<CODE>` is tried before `err.<CODE>`. */
  scope?: string;
  /** Extra or overriding placeholder values built from `details` (names, joined paths…). */
  params?: (details: Record<string, unknown>) => MessageParams;
  /** Wording for a status with no known code (404 "no longer exists"…). */
  byStatus?: Partial<Record<number, { title: PlainKey; description: PlainKey }>>;
  /** Headline when nothing matches (default `errors.generic.title`). */
  fallbackTitle?: PlainKey;
};

/** `details.errorCode` of an API error, if the server sent one. */
export function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError)) return undefined;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : undefined;
}

export function errorDetailsOf(error: unknown): Record<string, unknown> {
  return error instanceof ApiClientError && error.details ? error.details : {};
}

function primitive(value: unknown): string | number | undefined {
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return String(value);
  return undefined;
}

/** Placeholder values taken from an API error's `details`. */
export function detailParams(details: Record<string, unknown>): MessageParams {
  const params: MessageParams = {};
  for (const [name, value] of Object.entries(details)) {
    const single = primitive(value);
    if (single !== undefined) {
      params[name] = single;
    } else if (Array.isArray(value)) {
      const items = value
        .map(primitive)
        .filter((item): item is string | number => item !== undefined);
      if (items.length === value.length) params[name] = items.join(', ');
    }
  }
  return params;
}

function pickKey(code: string, scope: string | undefined, part: 'title' | 'desc'): string | null {
  if (scope && hasMessageKey(`err.${scope}.${code}.${part}`)) return `err.${scope}.${code}.${part}`;
  if (hasMessageKey(`err.${code}.${part}`)) return `err.${code}.${part}`;
  return null;
}

/** Message text of a failure that is not an Error, or has none. */
function rawMessage(error: unknown): string | null {
  if (error instanceof Error && error.message) return error.message;
  return null;
}

/** The server text, labelled so that nobody mistakes English output for the portal's wording. */
export function serverContentText(message: string | null): string {
  return message === null
    ? translateDynamic('errors.unknown')
    : translateDynamic('errors.serverContent', { message });
}

export function describeError(error: unknown, options: DescribeErrorOptions = {}): ErrorView {
  const apiError = error instanceof ApiClientError ? error : null;
  const code = errorCodeOf(error) ?? null;
  const message = rawMessage(error);
  const details = errorDetailsOf(error);
  const params: MessageParams = {
    ...detailParams(details),
    ...options.params?.(details),
    message: message ?? translateDynamic('errors.unknown'),
  };
  const base = {
    code,
    status: apiError?.status ?? null,
    requestId: apiError?.requestId ?? null,
    serverMessage: message,
  };

  if (code !== null) {
    const titleKey = pickKey(code, options.scope, 'title');
    if (titleKey !== null) {
      const descKey = pickKey(code, options.scope, 'desc');
      return {
        ...base,
        title: translateDynamic(titleKey, params),
        description:
          descKey !== null ? translateDynamic(descKey, params) : serverContentText(message),
        known: true,
      };
    }
  }

  const byStatus = apiError ? options.byStatus?.[apiError.status] : undefined;
  if (byStatus) {
    return {
      ...base,
      title: translateDynamic(byStatus.title, params),
      description: translateDynamic(byStatus.description, params),
      known: true,
    };
  }

  return {
    ...base,
    title: translateDynamic(options.fallbackTitle ?? 'errors.generic.title', params),
    description: serverContentText(message),
    known: false,
  };
}

/** One line for an InlineError/Alert: the translated description, or the labelled server text. */
export function errorText(error: unknown, options?: DescribeErrorOptions): string {
  return describeError(error, options).description;
}
