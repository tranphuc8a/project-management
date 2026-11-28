/**
 * Stable codes for the texts the engine and the workflow service write into a node run
 * (`reason` of a skipped node, `error` of a script node). The texts stay English and are what is
 * stored; the codes let a client translate them without parsing sentences. `classify*` recovers
 * the code from a stored text, so rows written before the codes existed are covered too.
 */
export const NODE_REASON_CODES = [
  'condition_false',
  'dependency_not_succeeded',
  'no_dependency_failed',
  'run_cancelled',
  'condition_error',
] as const;
export type NodeReasonCode = (typeof NODE_REASON_CODES)[number];

export const NODE_ERROR_CODES = [
  'script_failed',
  'script_timed_out',
  'script_cancelled',
  'script_start_failed',
] as const;
export type NodeErrorCode = (typeof NODE_ERROR_CODES)[number];

export type NodeCodeInfo<Code extends string> = {
  code: Code;
  params?: Record<string, string>;
};

const REASON_TEXT: Record<NodeReasonCode, (params: Record<string, string>) => string> = {
  condition_false: () => 'condition is false',
  dependency_not_succeeded: () => 'a dependency did not succeed',
  no_dependency_failed: () => 'no dependency failed',
  run_cancelled: () => 'run cancelled',
  condition_error: (p) => `condition could not be evaluated: ${p.detail}`,
};

const ERROR_TEXT: Record<NodeErrorCode, (params: Record<string, string>) => string> = {
  script_failed: () => 'Script failed',
  script_timed_out: () => 'Script timed_out',
  script_cancelled: () => 'Script cancelled',
  script_start_failed: (p) => `Failed to start script: ${p.detail}`,
};

export function nodeReasonText(code: NodeReasonCode, params: Record<string, string> = {}): string {
  return REASON_TEXT[code](params);
}

export function nodeErrorText(code: NodeErrorCode, params: Record<string, string> = {}): string {
  return ERROR_TEXT[code](params);
}

const CONDITION_ERROR_PREFIX = 'condition could not be evaluated: ';
const START_ERROR_PREFIX = 'Failed to start script: ';

export function classifyNodeReason(
  reason: string | null | undefined,
): NodeCodeInfo<NodeReasonCode> | null {
  if (!reason) return null;
  for (const code of NODE_REASON_CODES) {
    if (code !== 'condition_error' && REASON_TEXT[code]({}) === reason) return { code };
  }
  return reason.startsWith(CONDITION_ERROR_PREFIX)
    ? { code: 'condition_error', params: { detail: reason.slice(CONDITION_ERROR_PREFIX.length) } }
    : null;
}

export function classifyNodeError(
  error: string | null | undefined,
): NodeCodeInfo<NodeErrorCode> | null {
  if (!error) return null;
  for (const code of NODE_ERROR_CODES) {
    if (code !== 'script_start_failed' && ERROR_TEXT[code]({}) === error) return { code };
  }
  return error.startsWith(START_ERROR_PREFIX)
    ? { code: 'script_start_failed', params: { detail: error.slice(START_ERROR_PREFIX.length) } }
    : null;
}
