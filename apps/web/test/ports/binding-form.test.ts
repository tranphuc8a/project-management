import { describe, expect, it } from 'vitest';
import { CreatePortBindingSchema, UpdatePortBindingSchema } from '@dwp/contracts';
import type { PortBindingDto } from '@dwp/contracts';
import {
  emptyBindingForm,
  formFromBinding,
  toCreateBinding,
  toUpdateBinding,
  validateBindingForm,
} from '../../src/screens/ports/binding-form';

const binding: PortBindingDto = {
  id: 'b1',
  projectId: 'p1',
  actionId: 'a1',
  port: 3000,
  label: 'dev',
  createdAt: 1,
  updatedAt: 1,
};

describe('binding form', () => {
  it('requires a project (create only) and a valid port', () => {
    expect(Object.keys(validateBindingForm(emptyBindingForm, false)).sort()).toEqual([
      'port',
      'projectId',
    ]);
    expect(validateBindingForm({ ...emptyBindingForm, port: 70000 }, true).port).toBeDefined();
    expect(validateBindingForm({ ...emptyBindingForm, port: 8080 }, true)).toEqual({});
    expect(
      validateBindingForm(
        { ...emptyBindingForm, projectId: 'p', port: 1, label: 'x'.repeat(101) },
        false,
      ).label,
    ).toBeDefined();
  });

  it('builds requests the server schemas accept', () => {
    const request = toCreateBinding({
      projectId: 'p1',
      actionId: null,
      port: 8080,
      label: ' web ',
    });
    expect(CreatePortBindingSchema.safeParse(request).success).toBe(true);
    expect(request).toEqual({ projectId: 'p1', actionId: null, port: 8080, label: 'web' });
    expect(
      toCreateBinding({ projectId: 'p1', actionId: 'a1', port: 8080, label: ' ' }),
    ).not.toHaveProperty('label');
    const patch = toUpdateBinding({ ...formFromBinding(binding), port: 3001 }, binding);
    expect(patch).toEqual({ port: 3001 });
    expect(UpdatePortBindingSchema.safeParse(patch).success).toBe(true);
  });

  it('sends nothing when an edit changes nothing', () => {
    expect(toUpdateBinding(formFromBinding(binding), binding)).toBeNull();
    expect(toUpdateBinding({ ...formFromBinding(binding), label: 'prod' }, binding)).toEqual({
      label: 'prod',
    });
  });
});
