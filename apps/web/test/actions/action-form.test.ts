import { describe, expect, it } from 'vitest';
import { CreateActionSchema } from '@dwp/contracts';
import type { ActionDto } from '../../src/api/executions';
import {
  emptyActionForm,
  formFromAction,
  parseArgs,
  previewCommand,
  toCreateRequest,
  toUpdateRequest,
  validateActionForm,
  type ActionFormValues,
} from '../../src/screens/actions/action-form';

const action: ActionDto = {
  id: 'a1',
  projectId: 'p1',
  moduleId: null,
  category: 'build',
  name: 'Build',
  description: '',
  executable: 'npm',
  args: ['run', 'build'],
  useShell: false,
  workingDirectory: '/work/app',
  createdAt: 1,
  updatedAt: 1,
  timeoutMs: null,
  maxAttempts: 1,
  port: null,
};

const valid: ActionFormValues = {
  ...emptyActionForm,
  name: 'Test',
  category: 'test',
  executable: 'npm',
  argsText: 'test\n--runInBand',
};

describe('action form', () => {
  it('parses one argument per line and ignores blank lines', () => {
    expect(parseArgs('run\r\n\n  \nbuild --prod\n')).toEqual(['run', 'build --prod']);
    expect(parseArgs('')).toEqual([]);
  });

  it('requires name, category and executable', () => {
    const errors = validateActionForm({ ...emptyActionForm, category: ' ' });
    expect(Object.keys(errors).sort()).toEqual(['category', 'executable', 'name']);
    expect(validateActionForm(valid)).toEqual({});
  });

  it('validates timeout and attempts against the contract bounds', () => {
    expect(validateActionForm({ ...valid, timeoutMs: 0 }).timeoutMs).toBeDefined();
    expect(validateActionForm({ ...valid, timeoutMs: 86_400_001 }).timeoutMs).toBeDefined();
    expect(validateActionForm({ ...valid, timeoutMs: 1.5 }).timeoutMs).toBeDefined();
    expect(validateActionForm({ ...valid, timeoutMs: null }).timeoutMs).toBeUndefined();
    expect(validateActionForm({ ...valid, maxAttempts: 0 }).maxAttempts).toBeDefined();
    expect(validateActionForm({ ...valid, maxAttempts: 11 }).maxAttempts).toBeDefined();
    expect(validateActionForm({ ...valid, maxAttempts: 10 }).maxAttempts).toBeUndefined();
  });

  it('builds a create request the server schema accepts and omits an empty working directory', () => {
    const request = toCreateRequest({ ...valid, useShell: true, timeoutMs: 5000, maxAttempts: 3 });
    expect(CreateActionSchema.safeParse(request).success).toBe(true);
    expect(request).toMatchObject({
      name: 'Test',
      executable: 'npm',
      args: ['test', '--runInBand'],
      useShell: true,
      timeoutMs: 5000,
      maxAttempts: 3,
    });
    expect(request).not.toHaveProperty('workingDirectory');
    expect(request).not.toHaveProperty('description');
    expect(
      toCreateRequest({ ...valid, workingDirectory: ' /work/app/web ' }).workingDirectory,
    ).toBe('/work/app/web');
  });

  it('round-trips an existing action and sends only changed fields on update', () => {
    const values = formFromAction(action);
    expect(values.argsText).toBe('run\nbuild');
    expect(toUpdateRequest(values, action)).toBeNull();
    expect(toUpdateRequest({ ...values, useShell: true }, action)).toEqual({ useShell: true });
    expect(toUpdateRequest({ ...values, argsText: 'run\ntest' }, action)).toEqual({
      args: ['run', 'test'],
    });
    expect(toUpdateRequest({ ...values, timeoutMs: 1000, maxAttempts: 2 }, action)).toEqual({
      timeoutMs: 1000,
      maxAttempts: 2,
    });
    // Clearing the timeout is an explicit null.
    expect(
      toUpdateRequest(
        { ...formFromAction({ ...action, timeoutMs: 1000 }), timeoutMs: null },
        {
          ...action,
          timeoutMs: 1000,
        },
      ),
    ).toEqual({ timeoutMs: null });
  });

  it('validates, sends and clears the port', () => {
    expect(validateActionForm({ ...valid, port: 0 }).port).toBeDefined();
    expect(validateActionForm({ ...valid, port: 65_536 }).port).toBeDefined();
    expect(validateActionForm({ ...valid, port: 1.5 }).port).toBeDefined();
    expect(validateActionForm({ ...valid, port: 65_535 }).port).toBeUndefined();
    expect(validateActionForm({ ...valid, port: null }).port).toBeUndefined();
    expect(toCreateRequest({ ...valid, port: 3000 }).port).toBe(3000);
    expect(toCreateRequest(valid)).not.toHaveProperty('port');
    expect(CreateActionSchema.safeParse(toCreateRequest({ ...valid, port: 3000 })).success).toBe(
      true,
    );
    const withPort = { ...action, port: 3000 };
    expect(toUpdateRequest(formFromAction(withPort), withPort)).toBeNull();
    expect(toUpdateRequest({ ...formFromAction(action), port: 3001 }, action)).toEqual({
      port: 3001,
    });
    // Clearing the port is an explicit null.
    expect(toUpdateRequest({ ...formFromAction(withPort), port: null }, withPort)).toEqual({
      port: null,
    });
  });

  it('previews the command the way it will run', () => {
    expect(previewCommand(valid)).toBe('npm test --runInBand');
    expect(previewCommand(emptyActionForm)).toBe('');
  });
});
