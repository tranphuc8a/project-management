import { describe, expect, it } from 'vitest';
import {
  classifyNodeError,
  classifyNodeReason,
  NODE_ERROR_CODES,
  NODE_REASON_CODES,
  nodeErrorText,
  nodeReasonText,
} from '../../src/workflows';

describe('node reason and error codes', () => {
  it('every reason text maps back to its code (and its detail)', () => {
    for (const code of NODE_REASON_CODES) {
      const params = code === 'condition_error' ? { detail: 'unknown node "x"' } : undefined;
      const info = classifyNodeReason(nodeReasonText(code, params));
      expect(info).toEqual({ code, ...(params ? { params } : {}) });
    }
  });

  it('every engine error text maps back to its code (and its detail)', () => {
    for (const code of NODE_ERROR_CODES) {
      const params = code === 'script_start_failed' ? { detail: 'spawn ENOENT' } : undefined;
      const info = classifyNodeError(nodeErrorText(code, params));
      expect(info).toEqual({ code, ...(params ? { params } : {}) });
    }
  });

  it('keeps the stored English sentences byte for byte', () => {
    expect(nodeReasonText('dependency_not_succeeded')).toBe('a dependency did not succeed');
    expect(nodeReasonText('run_cancelled')).toBe('run cancelled');
    expect(nodeErrorText('script_timed_out')).toBe('Script timed_out');
  });

  it('gives no code to free text such as script stderr or an empty value', () => {
    expect(classifyNodeError('npm ERR! missing script')).toBeNull();
    expect(classifyNodeReason('something else')).toBeNull();
    expect(classifyNodeReason(null)).toBeNull();
    expect(classifyNodeError('')).toBeNull();
  });
});
