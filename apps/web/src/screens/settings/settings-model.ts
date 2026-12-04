import type {
  AppProfileDto,
  AppProfileSettingsDto,
  CreateEditorConfigRequest,
  EditorConfigDto,
  ProfileActivationDto,
  RestoreImpactDto,
  SecretsModeDto,
  UnavailableToolDto,
  ValidationReportDto,
} from '@dwp/contracts';
import {
  describeError,
  errorCodeOf,
  errorDetailsOf,
  formatFileSize,
  LANGUAGE_NATIVE_NAMES,
  translate,
  translateDynamic,
} from '../../i18n';
import { describeEditorReason } from '../files/files-model';

// Pure logic of the Settings screens (docs/18): tabs, application profiles, external editors and
// the backup/restore flow (snapshot parsing, validation report, restore impact, error mapping).

// --- Tabs -----------------------------------------------------------------------------------

export const SETTINGS_TABS = [
  {
    key: 'appearance',
    get label() {
      return translate('settings.tab.appearance');
    },
    get description() {
      return translate('settings.tab.appearance.description');
    },
  },
  {
    key: 'profiles',
    get label() {
      return translate('settings.tab.profiles');
    },
    get description() {
      return translate('settings.tab.profiles.description');
    },
  },
  {
    key: 'editors',
    get label() {
      return translate('settings.tab.editors');
    },
    get description() {
      return translate('settings.tab.editors.description');
    },
  },
  {
    key: 'backup',
    get label() {
      return translate('settings.tab.backup');
    },
    get description() {
      return translate('settings.tab.backup.description');
    },
  },
] as const;

export type SettingsTabKey = (typeof SETTINGS_TABS)[number]['key'];

export function tabFromPath(pathname: string): SettingsTabKey {
  const segment = pathname.split('/').filter(Boolean)[1];
  const found = SETTINGS_TABS.find((tab) => tab.key === segment);
  return found ? found.key : 'appearance';
}

export function tabPath(key: SettingsTabKey): string {
  return `/settings/${key}`;
}

// --- Errors ---------------------------------------------------------------------------------

/** `details.errorCode` of an API error (kept as an export for the other screens' models). */
export const errorDomainCode = errorCodeOf;

export type SettingsFailure = { code: string | null; title: string; description: string };

/** Errors of profile and editor routes (docs/18 "Ánh xạ lỗi Profiles / Editors"). */
export function describeProfileError(error: unknown): SettingsFailure {
  const { code, title, description } = describeError(error);
  return { code, title, description };
}

// --- Application profiles -------------------------------------------------------------------

export type ProfileFormValues = {
  name: string;
  theme: '' | 'light' | 'dark' | 'system';
  density: '' | 'comfortable' | 'compact';
  /** Interface language the profile sets ('' = leave the current one). */
  language: '' | 'vi' | 'en' | 'system';
  defaultEditorId: string;
  shell: string;
};

export const emptyProfileForm: ProfileFormValues = {
  name: '',
  theme: '',
  density: '',
  language: '',
  defaultEditorId: '',
  shell: '',
};

export function formFromProfile(profile: AppProfileDto): ProfileFormValues {
  const settings = profile.settings;
  return {
    name: profile.name,
    theme: settings.theme ?? '',
    density: settings.density ?? '',
    language: settings.language ?? '',
    defaultEditorId: settings.defaultEditorId ?? '',
    shell: settings.terminal?.shell ?? '',
  };
}

export function validateProfileForm(values: ProfileFormValues): { name?: string } {
  const name = values.name.trim();
  if (name === '') return { name: translate('settings.profile.nameRequired') };
  if (name.length > 100) return { name: translate('settings.profile.nameTooLong') };
  return {};
}

/**
 * Settings of the request. Only chosen fields are sent. For an edit, `previous` keeps the keys the
 * form does not show (shortcuts, preferences…) so editing does not drop them.
 */
export function settingsFromForm(
  values: ProfileFormValues,
  previous: AppProfileSettingsDto = {},
): AppProfileSettingsDto {
  const next: AppProfileSettingsDto = { ...previous };
  if (values.theme) next.theme = values.theme;
  else delete next.theme;
  if (values.density) next.density = values.density;
  else delete next.density;
  if (values.language) next.language = values.language;
  else delete next.language;
  if (values.defaultEditorId.trim()) next.defaultEditorId = values.defaultEditorId.trim();
  else delete next.defaultEditorId;
  const shell = values.shell.trim();
  const terminal = { ...(previous.terminal ?? {}) };
  if (shell) terminal.shell = shell;
  else delete terminal.shell;
  if (Object.keys(terminal).length > 0) next.terminal = terminal;
  else delete next.terminal;
  return next;
}

/** A language by its own name; "system" is a word, so it follows the interface language. */
function languageText(language: 'vi' | 'en' | 'system'): string {
  return language === 'system' ? translate('language.system') : LANGUAGE_NATIVE_NAMES[language];
}

/** One-line summary of what a profile sets (so the list is readable at a glance). */
export function summarizeProfile(settings: AppProfileSettingsDto): string[] {
  const parts: string[] = [];
  if (settings.theme) {
    parts.push(
      translate('settings.summary.theme', {
        value: translateDynamic(`settings.themeWord.${settings.theme}`),
      }),
    );
  }
  if (settings.density) {
    parts.push(
      translate('settings.summary.density', {
        value: translateDynamic(`settings.densityWord.${settings.density}`),
      }),
    );
  }
  if (settings.language)
    parts.push(`${translate('language.label')}: ${languageText(settings.language)}`);
  if (settings.defaultEditorId)
    parts.push(translate('settings.summary.editor', { value: settings.defaultEditorId }));
  if (settings.terminal?.shell)
    parts.push(translate('settings.summary.shell', { value: settings.terminal.shell }));
  if (settings.defaultWorkspaceId)
    parts.push(translate('settings.summary.workspace', { value: settings.defaultWorkspaceId }));
  return parts;
}

export function describeUnavailableTool(tool: UnavailableToolDto): string {
  const name = tool.name ?? tool.ref;
  return translate('settings.tool.line', {
    kind: translate(tool.kind === 'editor' ? 'settings.tool.editor' : 'settings.tool.shell'),
    name,
    reason: describeEditorReason(tool.reason),
  });
}

export type ActivationView = {
  /** Settings that took effect. */
  applied: string[];
  /** Tools the profile names that cannot run; none of them was replaced. */
  unavailable: string[];
  needsAttention: boolean;
};

export function describeActivation(activation: ProfileActivationDto): ActivationView {
  const unavailable = activation.unavailable.map(describeUnavailableTool);
  return {
    applied: activation.applied,
    unavailable,
    needsAttention: unavailable.length > 0,
  };
}

// --- External editors -----------------------------------------------------------------------

export type EditorFormValues = { name: string; executable: string; argsText: string };

export const emptyEditorForm: EditorFormValues = {
  name: '',
  executable: '',
  argsText: '{file}',
};

export function formFromEditor(editor: EditorConfigDto): EditorFormValues {
  return {
    name: editor.name,
    executable: editor.executable,
    argsText: editor.argsTemplate.join('\n'),
  };
}

/** One argument per line; blank lines are dropped (arguments are never split further). */
export function parseArgs(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '');
}

export type EditorFormErrors = { name?: string; executable?: string; args?: string };

export function validateEditorForm(values: EditorFormValues): EditorFormErrors {
  const errors: EditorFormErrors = {};
  if (values.name.trim() === '') errors.name = translate('settings.editor.nameRequired');
  else if (values.name.trim().length > 100) errors.name = translate('settings.editor.nameTooLong');
  if (values.executable.trim() === '')
    errors.executable = translate('settings.editor.executableRequired');
  const args = parseArgs(values.argsText);
  if (args.length > 0 || values.argsText.trim() !== '') {
    if (!args.some((arg) => arg.includes('{file}'))) {
      errors.args = translate('settings.editor.argsNeedFile', { file: '{file}' });
    } else if (
      args.some((arg) =>
        [...arg.matchAll(/\{([^{}]*)\}/g)].some(
          (match) => match[1] !== 'file' && match[1] !== 'line',
        ),
      )
    ) {
      errors.args = translate('settings.editor.argsPlaceholders', {
        file: '{file}',
        line: '{line}',
      });
    }
  }
  return errors;
}

export function editorRequest(values: EditorFormValues): CreateEditorConfigRequest {
  const args = parseArgs(values.argsText);
  return {
    name: values.name.trim(),
    executable: values.executable.trim(),
    ...(args.length > 0 ? { argsTemplate: args } : {}),
  };
}

export type EditorAvailabilityView = { tone: 'ok' | 'bad' | 'unknown'; label: string };

/** Availability as of the last check; `null` means it was never checked (not "unavailable"). */
export function editorAvailability(editor: EditorConfigDto): EditorAvailabilityView {
  if (editor.available === null)
    return { tone: 'unknown', label: translate('settings.editor.unchecked') };
  if (editor.available) return { tone: 'ok', label: translate('settings.editor.ready') };
  return {
    tone: 'bad',
    label: translate('settings.editor.unavailable', {
      reason: describeEditorReason(editor.unavailableReason),
    }),
  };
}

// --- Backup & restore -----------------------------------------------------------------------

/** The server refuses bodies above this size (docs/18). */
export const MAX_SNAPSHOT_BYTES = 34 * 1024 * 1024;

export function envOverrideWarning(): string {
  return translate('settings.export.envOverrideWarning');
}

export function secretExportConsequence(): string {
  return translate('settings.export.secretConsequence');
}

export function restoreReplaceText(): string {
  return translate('settings.restore.replaceText');
}

export function secretsModeText(mode: SecretsModeDto | null): string {
  switch (mode) {
    case 'none':
      return translate('settings.secrets.none');
    case 'plaintext':
      return translate('settings.secrets.plaintext');
    case 'encrypted':
      return translate('settings.secrets.encrypted');
    default:
      return translate('settings.secrets.unknown');
  }
}

export function exportFileName(secrets: 'none' | 'plaintext', now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-').replace('Z', '');
  return secrets === 'plaintext'
    ? `dwp-config-${stamp}-CO-SECRET.json`
    : `dwp-config-${stamp}.json`;
}

export const formatBytes = formatFileSize;

export type SnapshotParse = { ok: true; snapshot: unknown } | { ok: false; error: string };

/**
 * Parses the text of an imported file. A failure message never echoes any of the text (it could
 * hold secrets); it only says what is wrong at the file level.
 */
export function parseSnapshotText(text: string, sizeBytes = text.length): SnapshotParse {
  if (sizeBytes > MAX_SNAPSHOT_BYTES) {
    return {
      ok: false,
      error: translate('settings.snapshot.tooLarge', { limit: formatBytes(MAX_SNAPSHOT_BYTES) }),
    };
  }
  if (text.trim() === '') return { ok: false, error: translate('settings.snapshot.empty') };
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, error: translate('settings.snapshot.notObject') };
    }
    return { ok: true, snapshot: value };
  } catch {
    return { ok: false, error: translate('settings.snapshot.invalidJson') };
  }
}

export type ReportView = {
  valid: boolean;
  headline: string;
  schemaText: string;
  secretsText: string;
  rows: Array<{ table: string; count: number }>;
  totalRows: number;
  warnings: string[];
  errors: string[];
};

/** Shapes a validation report for display; it never carries values from the snapshot itself. */
export function describeReport(report: ValidationReportDto): ReportView {
  const rows = Object.entries(report.counts ?? {})
    .map(([table, count]) => ({ table, count }))
    .sort((left, right) => left.table.localeCompare(right.table));
  const totalRows = rows.reduce((sum, row) => sum + row.count, 0);
  const errors = report.errors ?? [];
  return {
    valid: report.valid,
    headline: report.valid
      ? translate('settings.report.valid')
      : errors.length > 0
        ? translate('settings.report.invalidCount', { n: errors.length })
        : translate('settings.report.invalid'),
    schemaText:
      report.schemaVersion === null
        ? translate('settings.report.schemaUnknown')
        : translate('settings.report.schema', { version: report.schemaVersion }),
    secretsText: secretsModeText(report.secrets),
    rows,
    totalRows,
    warnings: report.warnings ?? [],
    errors,
  };
}

export type ImpactRow = { table: string; current: number; incoming: number; delta: number };

/** Per table: rows now vs rows after the restore. Tables present on either side are listed. */
export function impactRows(impact: RestoreImpactDto): ImpactRow[] {
  const tables = new Set([...Object.keys(impact.current), ...Object.keys(impact.incoming)]);
  return [...tables]
    .map((table) => {
      const current = impact.current[table] ?? 0;
      const incoming = impact.incoming[table] ?? 0;
      return { table, current, incoming, delta: incoming - current };
    })
    .sort((left, right) => left.table.localeCompare(right.table));
}

/** Rows that change at all; unchanged tables are not worth the user's attention. */
export function changedImpactRows(rows: readonly ImpactRow[]): ImpactRow[] {
  return rows.filter((row) => row.delta !== 0 || row.current !== row.incoming);
}

/** Sentence of the "replace everything" confirmation; names how many secrets will be lost. */
export function replaceConfirmText(impact: RestoreImpactDto): string {
  const lost = impact.secrets.lost;
  return lost > 0
    ? translate('settings.restore.confirmReplaceLost', { lost })
    : translate('settings.restore.confirmReplace');
}

export function secretImpactLines(impact: RestoreImpactDto): string[] {
  const { secrets } = impact;
  const lines = [
    translate('settings.restore.secrets.line', {
      current: secrets.current,
      incoming: secrets.incoming,
    }),
  ];
  if (secrets.retained > 0) {
    lines.push(translate('settings.restore.secrets.retained', { n: secrets.retained }));
  }
  if (secrets.lost > 0) {
    lines.push(translate('settings.restore.secrets.lost', { n: secrets.lost }));
  }
  return lines;
}

export function previewExpired(expiresAt: number, now: number = Date.now()): boolean {
  return now >= expiresAt;
}

/** Whether the restore button may be pressed, and what is still missing when it may not. */
export function restoreBlockers(args: {
  replaceAcknowledged: boolean;
  requiresActiveRunsAcknowledgement: boolean;
  activeRunsAcknowledged: boolean;
  expired: boolean;
}): string[] {
  const reasons: string[] = [];
  if (args.expired) reasons.push(translate('settings.restore.blocker.expired'));
  if (!args.replaceAcknowledged) reasons.push(translate('settings.restore.blocker.replace'));
  if (args.requiresActiveRunsAcknowledgement && !args.activeRunsAcknowledged) {
    reasons.push(translate('settings.restore.blocker.activeRuns'));
  }
  return reasons;
}

export type BackupFailureKind =
  | 'snapshot-invalid'
  | 'token'
  | 'active-runs'
  | 'restore-failed'
  | 'write-failed'
  | 'confirm-required'
  | 'not-found'
  | 'too-large'
  | 'other';

export type BackupFailure = {
  kind: BackupFailureKind;
  title: string;
  description: string;
  /** The report attached to a `SNAPSHOT_INVALID` answer. */
  report?: ValidationReportDto;
  /** Restore failed halfway but the previous configuration is untouched. */
  intact?: boolean;
  preRestoreBackup?: string;
  /** The user can try again right away (re-preview) without changing anything. */
  retryable: boolean;
};

const TOKEN_REASONS = ['unknown', 'expired', 'used', 'mismatch'] as const;

function tokenReasonText(reason: string): string {
  return (TOKEN_REASONS as readonly string[]).includes(reason)
    ? translateDynamic(`settings.backup.tokenReason.${reason}`)
    : translate('settings.backup.tokenReason.fallback');
}

/** Maps config export/validate/restore errors (docs/18 "Ánh xạ lỗi Config") to user wording. */
export function describeBackupError(error: unknown): BackupFailure {
  const details = errorDetailsOf(error);
  const numberOf = (value: unknown): number => (typeof value === 'number' ? value : 0);
  const view = describeError(error, {
    scope: 'backup',
    params: (found) => {
      const reason = typeof found.reason === 'string' ? found.reason : '';
      return {
        reasonText: tokenReasonText(reason),
        executions: numberOf(found.executions),
        workflowRuns: numberOf(found.workflowRuns),
        limit: formatBytes(MAX_SNAPSHOT_BYTES),
        preRestoreBackup: typeof found.preRestoreBackup === 'string' ? found.preRestoreBackup : '',
      };
    },
  });
  const { title, description } = view;
  switch (view.code) {
    case 'SNAPSHOT_INVALID': {
      const report = details.report as ValidationReportDto | undefined;
      return {
        kind: 'snapshot-invalid',
        title,
        description,
        ...(report ? { report } : {}),
        retryable: false,
      };
    }
    case 'CONFIRMATION_INVALID':
      return { kind: 'token', title, description, retryable: true };
    case 'CONFIRMATION_REQUIRED':
      return { kind: 'confirm-required', title, description, retryable: false };
    case 'ACTIVE_RUNS':
      return { kind: 'active-runs', title, description, retryable: true };
    case 'RESTORE_FAILED': {
      const preRestoreBackup =
        typeof details.preRestoreBackup === 'string' ? details.preRestoreBackup : undefined;
      const intact = details.previousConfigurationIntact === true;
      const copy = preRestoreBackup
        ? translate('settings.backup.preRestoreCopy', { name: preRestoreBackup })
        : '';
      return {
        kind: 'restore-failed',
        title,
        description: intact
          ? translate('settings.backup.restoreIntact', { copy })
          : translate('settings.backup.restoreNotIntact', { copy }),
        intact,
        ...(preRestoreBackup ? { preRestoreBackup } : {}),
        retryable: true,
      };
    }
    case 'BACKUP_WRITE_FAILED':
      return { kind: 'write-failed', title, description, retryable: true };
    case 'BACKUP_NOT_FOUND':
      return { kind: 'not-found', title, description, retryable: false };
    case 'PAYLOAD_TOO_LARGE':
      return { kind: 'too-large', title, description, retryable: false };
    default:
      return { kind: 'other', title, description, retryable: false };
  }
}
