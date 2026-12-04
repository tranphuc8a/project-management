import { describe, expect, it } from 'vitest';
import type { ProjectDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  buildPatch,
  describeDuplicateError,
  describeProjectError,
  duplicateName,
  emptyModuleForm,
  isDirty,
  isInsideProject,
  normalizeTags,
  parsePort,
  toFormValues,
  toModuleInput,
  validateModuleForm,
  validateProjectForm,
} from '../../src/screens/projects/project-edit';

const project: ProjectDto = {
  id: 'p1',
  name: 'alpha',
  description: 'Web chính',
  path: '/work/alpha',
  projectType: null,
  language: 'TypeScript',
  framework: null,
  workingDirectory: '.',
  defaultPort: 3000,
  tags: ['web', 'ui'],
  favorite: false,
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 1,
};

describe('isInsideProject', () => {
  it('accepts the root and nested relative paths', () => {
    expect(isInsideProject('/work/alpha', '.')).toBe(true);
    expect(isInsideProject('/work/alpha', 'packages/api')).toBe(true);
    expect(isInsideProject('/work/alpha', 'a/../b')).toBe(true);
  });

  it('rejects paths that climb out of the project', () => {
    expect(isInsideProject('/work/alpha', '..')).toBe(false);
    expect(isInsideProject('/work/alpha', '../beta')).toBe(false);
    expect(isInsideProject('/work/alpha', 'a/../../beta')).toBe(false);
  });

  it('checks absolute paths against the project root', () => {
    expect(isInsideProject('/work/alpha', '/work/alpha/src')).toBe(true);
    expect(isInsideProject('/work/alpha/', '/work/alpha')).toBe(true);
    expect(isInsideProject('/work/alpha', '/work/alpha-other')).toBe(false);
    expect(isInsideProject('/work/alpha', '/etc')).toBe(false);
    expect(isInsideProject('/work/alpha', '/work/alpha/../beta')).toBe(false);
  });

  it('understands Windows separators and drive letters', () => {
    expect(isInsideProject('C:\\work\\alpha', 'C:\\work\\alpha\\src')).toBe(true);
    expect(isInsideProject('C:\\work\\alpha', 'c:/work/alpha/src')).toBe(true);
    expect(isInsideProject('C:\\work\\alpha', 'D:\\work\\alpha')).toBe(false);
    expect(isInsideProject('C:\\work\\alpha', '..\\beta')).toBe(false);
  });
});

describe('parsePort', () => {
  it('treats empty text as no port and validates the range', () => {
    expect(parsePort('')).toEqual({ value: null, valid: true });
    expect(parsePort(' 8080 ')).toEqual({ value: 8080, valid: true });
    expect(parsePort('0').valid).toBe(false);
    expect(parsePort('65536').valid).toBe(false);
    expect(parsePort('80a').valid).toBe(false);
    expect(parsePort('-1').valid).toBe(false);
  });
});

describe('project form', () => {
  it('starts clean and is not dirty', () => {
    const values = toFormValues(project);
    expect(validateProjectForm(values, project)).toEqual({});
    expect(isDirty(values, project)).toBe(false);
    expect(buildPatch(values, project)).toEqual({});
  });

  it('reports every invalid field', () => {
    const errors = validateProjectForm(
      {
        ...toFormValues(project),
        name: '  ',
        workingDirectory: '../outside',
        defaultPort: '70000',
        language: 'x'.repeat(101),
        tags: ['y'.repeat(101)],
      },
      project,
    );
    expect(Object.keys(errors).sort()).toEqual([
      'defaultPort',
      'language',
      'name',
      'tags',
      'workingDirectory',
    ]);
  });

  it('builds a patch with only the changed fields and nulls cleared ones', () => {
    const values = {
      ...toFormValues(project),
      name: '  alpha-2 ',
      language: '',
      defaultPort: '',
      projectType: 'web-app',
      tags: ['web', 'UI', 'ui', ' new '],
    };
    expect(buildPatch(values, project)).toEqual({
      name: 'alpha-2',
      language: null,
      defaultPort: null,
      projectType: 'web-app',
      tags: ['web', 'UI', 'new'],
    });
    expect(isDirty(values, project)).toBe(true);
  });

  it('does not report a change for whitespace-only edits of unchanged values', () => {
    const values = { ...toFormValues(project), name: ' alpha ', framework: '  ' };
    expect(buildPatch(values, project)).toEqual({});
  });

  it('keeps tag order and removes case-insensitive duplicates', () => {
    expect(normalizeTags(['b', 'A', 'a', '', ' b '])).toEqual(['b', 'A']);
  });
});

describe('module form', () => {
  it('requires a name, a kind and a path inside the project', () => {
    expect(validateModuleForm(emptyModuleForm, project)).toMatchObject({
      name: expect.any(String),
      kind: expect.any(String),
      path: expect.any(String),
    });
    expect(
      validateModuleForm(
        { name: 'api', kind: 'service', path: '../escape', defaultPort: '' },
        project,
      ).path,
    ).toMatch(/trong project/);
    expect(
      validateModuleForm(
        { name: 'api', kind: 'service', path: 'apps/api', defaultPort: 'x' },
        project,
      ),
    ).toEqual({ defaultPort: expect.any(String) });
  });

  it('builds the request body with a numeric or null port', () => {
    expect(
      toModuleInput({ name: ' api ', kind: 'service ', path: ' apps/api', defaultPort: '4000' }),
    ).toEqual({ name: 'api', kind: 'service', path: 'apps/api', defaultPort: 4000 });
    expect(
      toModuleInput({ name: 'api', kind: 'service', path: 'apps/api', defaultPort: '' })
        .defaultPort,
    ).toBeNull();
  });
});

describe('duplicate helpers', () => {
  it('names the copy after the source', () => {
    expect(duplicateName('alpha')).toBe('alpha (bản sao)');
  });

  it('explains every failure of the duplicate endpoint', () => {
    const failure = (status: number, code: ConstructorParameters<typeof ApiClientError>[1]) =>
      new ApiClientError(status, code, 'raw');
    expect(describeDuplicateError(failure(422, 'VALIDATION_FAILED'))).toMatch(/chọn thư mục khác/);
    expect(describeDuplicateError(failure(409, 'CONFLICT'))).toMatch(/chọn thư mục khác/);
    expect(describeDuplicateError(failure(403, 'PATH_NOT_ALLOWED'))).toMatch(/không được phép/);
    expect(describeDuplicateError(failure(404, 'NOT_FOUND'))).toMatch(/không còn tồn tại/);
    expect(describeDuplicateError(failure(500, 'INTERNAL_ERROR'))).toBe('Nội dung từ máy chủ: raw');
    expect(describeDuplicateError(new Error('mạng lỗi'))).toBe('mạng lỗi');
  });
});

describe('project error codes', () => {
  const coded = (
    status: number,
    code: ConstructorParameters<typeof ApiClientError>[1],
    errorCode: string,
  ) => new ApiClientError(status, code, 'raw', { errorCode });

  it('prefers details.errorCode over the generic API code', () => {
    expect(
      describeProjectError(coded(400, 'VALIDATION_FAILED', 'REQUEST_VALIDATION_FAILED')).message,
    ).toBe('Máy chủ từ chối dữ liệu: raw');
    expect(describeProjectError(coded(409, 'CONFLICT', 'PROJECT_PATH_CONFLICT')).message).toMatch(
      /đường dẫn/,
    );
    expect(describeDuplicateError(coded(422, 'VALIDATION_FAILED', 'PROJECT_SAME_PATH'))).toMatch(
      /trùng thư mục của project nguồn/,
    );
    expect(
      describeDuplicateError(coded(400, 'VALIDATION_FAILED', 'REQUEST_VALIDATION_FAILED')),
    ).toBe('Máy chủ từ chối dữ liệu: raw');
  });
});

describe('server errors', () => {
  const failure = (code: ConstructorParameters<typeof ApiClientError>[1], message = 'm') =>
    new ApiClientError(403, code, message);

  it('points a rejected path at the working directory field', () => {
    const result = describeProjectError(failure('PATH_NOT_ALLOWED'));
    expect(result.field).toBe('workingDirectory');
    expect(result.message).toMatch(/không được phép/);
  });

  it('explains conflicts, missing projects and unknown failures', () => {
    expect(describeProjectError(failure('CONFLICT')).message).toMatch(/đường dẫn/);
    expect(describeProjectError(failure('NOT_FOUND')).message).toMatch(/không còn tồn tại/);
    expect(describeProjectError(failure('INTERNAL_ERROR', 'Hỏng rồi')).message).toBe(
      'Nội dung từ máy chủ: Hỏng rồi',
    );
    expect(describeProjectError(new Error('mạng lỗi')).message).toBe('mạng lỗi');
  });
});
