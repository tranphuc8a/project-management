import type { CreateActionRequest, UpdateActionRequest } from '@dwp/contracts';
import type { ActionDto } from '../../api/executions';
import { translate } from '../../i18n';

export type ActionFormValues = {
  name: string;
  category: string;
  description: string;
  executable: string;
  /** One argument per line. */
  argsText: string;
  useShell: boolean;
  workingDirectory: string;
  /** TCP port the action listens on (1-65535); null = none. */
  port: number | null;
  /** Milliseconds; null = no timeout. */
  timeoutMs: number | null;
  maxAttempts: number;
};

export type ActionFormField = keyof ActionFormValues;
export type ActionFormErrors = Partial<Record<ActionFormField, string>>;

export const emptyActionForm: ActionFormValues = {
  name: '',
  category: 'run',
  description: '',
  executable: '',
  argsText: '',
  useShell: false,
  workingDirectory: '',
  port: null,
  timeoutMs: null,
  maxAttempts: 1,
};

export const shellWarningTitle = (): string => translate('actions.shell.title');
export const shellWarningText = (): string => translate('actions.shell.text');

const LIMITS = { name: 200, category: 50, executable: 4096, arg: 8192, args: 200, cwd: 4096 };

export function formFromAction(action: ActionDto): ActionFormValues {
  return {
    name: action.name,
    category: action.category,
    description: action.description ?? '',
    executable: action.executable,
    argsText: action.args.join('\n'),
    useShell: action.useShell,
    workingDirectory: action.workingDirectory,
    port: action.port ?? null,
    timeoutMs: action.timeoutMs ?? null,
    maxAttempts: action.maxAttempts ?? 1,
  };
}

/** One argument per line; blank lines are ignored and `\r` is stripped. */
export function parseArgs(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim().length > 0);
}

export function validateActionForm(values: ActionFormValues): ActionFormErrors {
  const errors: ActionFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = translate('actions.val.nameRequired');
  else if (name.length > LIMITS.name)
    errors.name = translate('actions.val.nameMax', { max: LIMITS.name });

  const category = values.category.trim();
  if (!category) errors.category = translate('actions.val.categoryRequired');
  else if (category.length > LIMITS.category) {
    errors.category = translate('actions.val.categoryMax', { max: LIMITS.category });
  }

  const executable = values.executable.trim();
  if (!executable) errors.executable = translate('actions.val.executableRequired');
  else if (executable.length > LIMITS.executable) {
    errors.executable = translate('actions.val.max', { max: LIMITS.executable });
  }

  const args = parseArgs(values.argsText);
  if (args.length > LIMITS.args)
    errors.argsText = translate('actions.val.argsMax', { max: LIMITS.args });
  else if (args.some((arg) => arg.length > LIMITS.arg)) {
    errors.argsText = translate('actions.val.argMax', { max: LIMITS.arg });
  }

  if (values.workingDirectory.trim().length > LIMITS.cwd) {
    errors.workingDirectory = translate('actions.val.max', { max: LIMITS.cwd });
  }

  if (values.port !== null && values.port !== undefined) {
    if (!Number.isInteger(values.port) || values.port < 1 || values.port > 65_535) {
      errors.port = translate('actions.val.port');
    }
  }

  if (values.timeoutMs !== null) {
    if (
      !Number.isInteger(values.timeoutMs) ||
      values.timeoutMs < 1 ||
      values.timeoutMs > 86_400_000
    ) {
      errors.timeoutMs = translate('actions.val.timeout');
    }
  }
  if (!Number.isInteger(values.maxAttempts) || values.maxAttempts < 1 || values.maxAttempts > 10) {
    errors.maxAttempts = translate('actions.val.attempts');
  }
  return errors;
}

export function toCreateRequest(values: ActionFormValues): CreateActionRequest {
  const request: CreateActionRequest = {
    name: values.name.trim(),
    category: values.category.trim(),
    executable: values.executable.trim(),
    args: parseArgs(values.argsText),
    useShell: values.useShell,
    timeoutMs: values.timeoutMs,
    maxAttempts: values.maxAttempts,
  };
  if (values.description.trim()) request.description = values.description.trim();
  // Empty = let the server default to the project's working directory.
  if (values.workingDirectory.trim()) request.workingDirectory = values.workingDirectory.trim();
  // Only a set port is sent on create; clearing one is an explicit null on update.
  if (values.port !== null && values.port !== undefined) request.port = values.port;
  return request;
}

/** Only the fields that changed; null when nothing changed. */
export function toUpdateRequest(
  values: ActionFormValues,
  original: ActionDto,
): UpdateActionRequest | null {
  const next = toCreateRequest(values);
  const patch: UpdateActionRequest = {};
  if (next.name !== original.name) patch.name = next.name;
  if (next.category !== original.category) patch.category = next.category;
  if ((next.description ?? '') !== (original.description ?? '')) {
    patch.description = next.description ?? '';
  }
  if (next.executable !== original.executable) patch.executable = next.executable;
  const nextArgs = next.args ?? [];
  if (nextArgs.length !== original.args.length || nextArgs.some((a, i) => a !== original.args[i])) {
    patch.args = nextArgs;
  }
  if (next.useShell !== original.useShell) patch.useShell = next.useShell;
  if (next.workingDirectory && next.workingDirectory !== original.workingDirectory) {
    patch.workingDirectory = next.workingDirectory;
  }
  if ((next.port ?? null) !== (original.port ?? null)) patch.port = next.port ?? null;
  if ((next.timeoutMs ?? null) !== (original.timeoutMs ?? null)) patch.timeoutMs = next.timeoutMs;
  if (next.maxAttempts !== (original.maxAttempts ?? 1)) patch.maxAttempts = next.maxAttempts;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Compact "npm run build" preview shown under the form; mirrors how the server will execute. */
export function previewCommand(values: ActionFormValues): string {
  const parts = [values.executable.trim(), ...parseArgs(values.argsText)].filter(Boolean);
  return parts.length === 0 ? '' : parts.join(' ');
}
