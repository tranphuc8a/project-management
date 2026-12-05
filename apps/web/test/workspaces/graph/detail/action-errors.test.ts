import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../../../src/api/client';
import {
  allowedActionsText,
  describeNodeActionError,
} from '../../../../src/screens/workspaces/graph/detail/action-errors';

const conflict = (errorCode: string, details: Record<string, unknown> = {}) =>
  new ApiClientError(409, 'CONFLICT', 'English server text', { errorCode, ...details });

describe('describeNodeActionError', () => {
  it('explains an invalid node action with the state and what is allowed', () => {
    const failure = describeNodeActionError(
      conflict('WORKSPACE_NODE_ACTION_INVALID', {
        state: 'running',
        allowed: ['cancel', 'retry_now'],
      }),
    );
    expect(failure.kind).toBe('invalid_state');
    expect(failure.code).toBe('WORKSPACE_NODE_ACTION_INVALID');
    expect(failure.title).toBe('Node không còn ở trạng thái cho phép thao tác này');
    expect(failure.description).toContain('“Đang chạy”');
    expect(failure.description).toContain('Hủy node, Thử ngay');
    expect(failure.description).not.toContain('English server text');
  });

  it('says nothing is possible when the list is empty', () => {
    const failure = describeNodeActionError(
      conflict('WORKSPACE_NODE_ACTION_INVALID', { state: 'succeeded', allowed: [] }),
    );
    expect(failure.description).toContain('không có thao tác nào');
  });

  it('a busy workspace names the operation in progress', () => {
    const failure = describeNodeActionError(
      conflict('WORKSPACE_BUSY', { runId: 'r1', operation: 'stop' }),
    );
    expect(failure.kind).toBe('busy');
    expect(failure.title).toContain('dừng');
    expect(failure.description).toContain('dừng');
  });

  it('a vanished run or member reads as gone', () => {
    const failure = describeNodeActionError(
      new ApiClientError(404, 'NOT_FOUND', 'x', { errorCode: 'WORKSPACE_RUN_NOT_FOUND' }),
    );
    expect(failure.kind).toBe('gone');
  });

  it('an unknown failure keeps the labelled server text', () => {
    const failure = describeNodeActionError(new Error('boom'));
    expect(failure.kind).toBe('other');
    expect(failure.description).toContain('boom');
  });
});

describe('allowedActionsText', () => {
  it('names actions in words and ignores junk', () => {
    expect(allowedActionsText(['skip', 'mark_success'])).toBe('Bỏ qua node, Đánh dấu thành công');
    expect(allowedActionsText('nope')).toBe('không có thao tác nào');
    expect(allowedActionsText(['future_action'])).toBe('future_action');
  });
});
