import type { ProjectDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { describeError, errorCodeOf, translate } from '../../i18n';
import type { ModuleInput, ProjectPatch } from '../../api/projects';

// Pure model of the project edit, module and duplicate forms (no React, unit-tested).

export type ProjectFormValues = {
  name: string;
  description: string;
  projectType: string;
  language: string;
  framework: string;
  workingDirectory: string;
  /** Kept as text while typing; '' = no default port. */
  defaultPort: string;
  tags: string[];
};

export type FormErrors<K extends string> = Partial<Record<K, string>>;
export type ProjectField = keyof ProjectFormValues;

export function toFormValues(project: ProjectDto): ProjectFormValues {
  return {
    name: project.name,
    description: project.description,
    projectType: project.projectType ?? '',
    language: project.language ?? '',
    framework: project.framework ?? '',
    workingDirectory: project.workingDirectory,
    defaultPort: project.defaultPort === null ? '' : String(project.defaultPort),
    tags: [...project.tags],
  };
}

const trim = (value: string) => value.trim();

/** Port typed as text: '' means none, otherwise an integer 1..65535. */
export function parsePort(text: string): { value: number | null; valid: boolean } {
  const trimmed = trim(text);
  if (trimmed === '') return { value: null, valid: true };
  if (!/^\d+$/.test(trimmed)) return { value: null, valid: false };
  const value = Number(trimmed);
  return value >= 1 && value <= 65535 ? { value, valid: true } : { value: null, valid: false };
}

/** Resolves `.` and `..` of a path; returns null when it climbs above its start. */
function resolveSegments(path: string, start: string[]): string[] | null {
  const parts = [...start];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts;
}

const normalizeSlashes = (value: string) => value.replace(/\\/g, '/');
const isAbsolutePath = (value: string) => /^([A-Za-z]:)?\//.test(value);

/** True when `candidate` (relative to or absolute under `projectPath`) stays inside the project. */
export function isInsideProject(projectPath: string, candidate: string): boolean {
  const root = normalizeSlashes(projectPath).replace(/\/+$/, '');
  const target = normalizeSlashes(candidate.trim());
  const rootParts = resolveSegments(root, []);
  if (rootParts === null) return false;
  if (isAbsolutePath(target)) {
    const targetParts = resolveSegments(target, []);
    if (targetParts === null || targetParts.length < rootParts.length) return false;
    // Windows drive letters compare case-insensitively.
    return rootParts.every((part, index) => {
      const other = targetParts[index] ?? '';
      return (
        part === other ||
        (index === 0 && /^[A-Za-z]:$/.test(part) && part.toLowerCase() === other.toLowerCase())
      );
    });
  }
  // Relative: it must not climb above its own start (`../x` or `a/../../x`).
  return resolveSegments(target, []) !== null;
}

export const projectNameMax = 200;
export const descriptionMax = 4000;
export const shortFieldMax = 100;
export const pathMax = 4096;
export const tagMax = 100;

export function validateProjectForm(
  values: ProjectFormValues,
  project: Pick<ProjectDto, 'path'>,
): FormErrors<ProjectField> {
  const errors: FormErrors<ProjectField> = {};
  if (trim(values.name) === '') errors.name = translate('projects.val.nameRequired');
  else if (trim(values.name).length > projectNameMax) {
    errors.name = translate('projects.val.nameMax', { max: projectNameMax });
  }
  if (values.description.length > descriptionMax) {
    errors.description = translate('projects.val.descMax', { max: descriptionMax });
  }
  for (const field of ['projectType', 'language', 'framework'] as const) {
    if (trim(values[field]).length > shortFieldMax) {
      errors[field] = translate('projects.val.fieldMax', { max: shortFieldMax });
    }
  }
  const directory = trim(values.workingDirectory);
  if (directory === '') errors.workingDirectory = translate('projects.val.dirRequired');
  else if (directory.length > pathMax)
    errors.workingDirectory = translate('projects.val.fieldMax', { max: pathMax });
  else if (!isInsideProject(project.path, directory)) {
    errors.workingDirectory = translate('projects.val.dirInside');
  }
  if (!parsePort(values.defaultPort).valid) {
    errors.defaultPort = translate('projects.val.port');
  }
  const tooLong = values.tags.find((tag) => trim(tag).length > tagMax);
  if (tooLong !== undefined) errors.tags = translate('projects.val.tagMax', { max: tagMax });
  else if (values.tags.length > 100) errors.tags = translate('projects.val.tagsMax');
  return errors;
}

/** Tags trimmed, empty ones dropped and duplicates (case-insensitive) removed, order kept. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const value = trim(tag);
    const key = value.toLowerCase();
    if (value === '' || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

const sameTags = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((tag, index) => tag === right[index]);

/** The PATCH body with only the fields the user actually changed ({} = nothing to save). */
export function buildPatch(values: ProjectFormValues, original: ProjectDto): ProjectPatch {
  const patch: ProjectPatch = {};
  const nullable = (text: string) => (trim(text) === '' ? null : trim(text));
  if (trim(values.name) !== original.name) patch.name = trim(values.name);
  if (values.description !== original.description) patch.description = values.description;
  if (nullable(values.projectType) !== original.projectType) {
    patch.projectType = nullable(values.projectType);
  }
  if (nullable(values.language) !== original.language) patch.language = nullable(values.language);
  if (nullable(values.framework) !== original.framework) {
    patch.framework = nullable(values.framework);
  }
  if (trim(values.workingDirectory) !== original.workingDirectory) {
    patch.workingDirectory = trim(values.workingDirectory);
  }
  const port = parsePort(values.defaultPort).value;
  if (port !== original.defaultPort) patch.defaultPort = port;
  const tags = normalizeTags(values.tags);
  if (!sameTags(tags, original.tags)) patch.tags = tags;
  return patch;
}

export const isDirty = (values: ProjectFormValues, original: ProjectDto): boolean =>
  Object.keys(buildPatch(values, original)).length > 0;

// --- Modules ----------------------------------------------------------------------------------

export type ModuleFormValues = { name: string; path: string; kind: string; defaultPort: string };
export type ModuleField = keyof ModuleFormValues;

export const emptyModuleForm: ModuleFormValues = { name: '', path: '', kind: '', defaultPort: '' };

export function validateModuleForm(
  values: ModuleFormValues,
  project: Pick<ProjectDto, 'path'>,
): FormErrors<ModuleField> {
  const errors: FormErrors<ModuleField> = {};
  if (trim(values.name) === '') errors.name = translate('projects.val.moduleNameRequired');
  else if (trim(values.name).length > projectNameMax)
    errors.name = translate('projects.val.fieldMax', { max: projectNameMax });
  if (trim(values.kind) === '') errors.kind = translate('projects.val.moduleKindRequired');
  else if (trim(values.kind).length > shortFieldMax)
    errors.kind = translate('projects.val.fieldMax', { max: shortFieldMax });
  const path = trim(values.path);
  if (path === '') errors.path = translate('projects.val.modulePathRequired');
  else if (!isInsideProject(project.path, path))
    errors.path = translate('projects.val.modulePathInside');
  if (!parsePort(values.defaultPort).valid) {
    errors.defaultPort = translate('projects.val.port');
  }
  return errors;
}

export function toModuleInput(values: ModuleFormValues): ModuleInput {
  return {
    name: trim(values.name),
    path: trim(values.path),
    kind: trim(values.kind),
    defaultPort: parsePort(values.defaultPort).value,
  };
}

// --- Duplicate and clone ---------------------------------------------------------------------

export function duplicateName(name: string): string {
  return translate('projects.dup.name', { name });
}

export const duplicateKindLabels = {
  project: 'Project',
  module: 'Module',
  action: 'Action',
} as const;

// Project-domain error codes (details.errorCode). A server that predates them only sends the generic
// API code, which is mapped onto the same wording.
const LEGACY_PROJECT_CODE: Record<string, string> = {
  PATH_NOT_ALLOWED: 'PROJECT_PATH_NOT_ALLOWED',
  CONFLICT: 'PROJECT_PATH_CONFLICT',
  NOT_FOUND: 'PROJECT_NOT_FOUND',
  VALIDATION_FAILED: 'REQUEST_VALIDATION_FAILED',
};
const LEGACY_DUPLICATE_CODE: Record<string, string> = {
  ...LEGACY_PROJECT_CODE,
  VALIDATION_FAILED: 'PROJECT_SAME_PATH',
};

function projectCodeOf(error: ApiClientError, legacy: Record<string, string>): string | undefined {
  return errorCodeOf(error) ?? legacy[error.code];
}

/** Wording of a project failure; `code` is the project-domain code that was recognised. */
function describeProjectFailure(
  error: ApiClientError,
  scope: 'project' | 'projectDup',
  legacy: Record<string, string>,
): { code: string | undefined; text: string } {
  const code = projectCodeOf(error, legacy);
  // Rebuild the error with the resolved code so describeError finds the dictionary entry.
  const resolved =
    code !== undefined && errorCodeOf(error) !== code
      ? new ApiClientError(
          error.status,
          error.code,
          error.message,
          { ...error.details, errorCode: code },
          error.requestId,
        )
      : error;
  return { code, text: describeError(resolved, { scope }).description };
}

/** User-facing text for a failed `POST /projects/:id/duplicate`. */
export function describeDuplicateError(error: unknown): string {
  if (!(error instanceof ApiClientError)) {
    return error instanceof Error ? error.message : translate('projects.dup.unknownError');
  }
  return describeProjectFailure(error, 'projectDup', LEGACY_DUPLICATE_CODE).text;
}

// --- Server errors ----------------------------------------------------------------------------

/** User-facing text for a failed save; `field` is set when the problem belongs to one input. */
export function describeProjectError(error: unknown): { message: string; field?: ProjectField } {
  if (!(error instanceof ApiClientError)) {
    return {
      message: error instanceof Error ? error.message : translate('projects.edit.unknownError'),
    };
  }
  const { code, text } = describeProjectFailure(error, 'project', LEGACY_PROJECT_CODE);
  return code === 'PROJECT_PATH_NOT_ALLOWED'
    ? { message: text, field: 'workingDirectory' }
    : { message: text };
}
