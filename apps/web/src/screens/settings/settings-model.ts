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
import { ApiClientError } from '../../api/client';
import { formatFileSize, LANGUAGE_NATIVE_NAMES, translate } from '../../i18n';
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

export function errorDomainCode(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError)) return undefined;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : undefined;
}

export type SettingsFailure = { code: string | null; title: string; description: string };

/** Errors of profile and editor routes (docs/18 "Ánh xạ lỗi Profiles / Editors"). */
export function describeProfileError(error: unknown): SettingsFailure {
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const code = errorDomainCode(error) ?? null;
  switch (code) {
    case 'PROFILE_NAME_CONFLICT':
      return {
        code,
        title: 'Tên profile đã tồn tại',
        description: 'Đã có profile cùng tên. Chọn tên khác.',
      };
    case 'PROFILE_NOT_FOUND':
      return {
        code,
        title: 'Profile không còn tồn tại',
        description: 'Profile đã bị xóa ở nơi khác. Danh sách sẽ được làm mới.',
      };
    case 'PROFILE_INVALID':
      return { code, title: 'Thiết lập của profile không hợp lệ', description: message };
    case 'EDITOR_NAME_CONFLICT':
      return {
        code,
        title: 'Tên editor đã tồn tại',
        description: 'Đã có editor cùng tên. Chọn tên khác.',
      };
    case 'EDITOR_NOT_FOUND':
      return {
        code,
        title: 'Editor không còn tồn tại',
        description: 'Editor đã bị xóa ở nơi khác. Danh sách sẽ được làm mới.',
      };
    case 'EDITOR_INVALID':
      return { code, title: 'Cấu hình editor không hợp lệ', description: message };
    default:
      return { code, title: 'Thao tác thất bại', description: message };
  }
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
  if (name === '') return { name: 'Nhập tên profile.' };
  if (name.length > 100) return { name: 'Tên profile tối đa 100 ký tự.' };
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

const themeLabels = { light: 'sáng', dark: 'tối', system: 'theo hệ thống' } as const;
const densityLabels = { comfortable: 'thoáng', compact: 'gọn' } as const;

/** One-line summary of what a profile sets (so the list is readable at a glance). */
export function summarizeProfile(settings: AppProfileSettingsDto): string[] {
  const parts: string[] = [];
  if (settings.theme) parts.push(`Giao diện ${themeLabels[settings.theme]}`);
  if (settings.density) parts.push(`Mật độ ${densityLabels[settings.density]}`);
  if (settings.language)
    parts.push(`${translate('language.label')}: ${languageText(settings.language)}`);
  if (settings.defaultEditorId) parts.push(`Editor mặc định: ${settings.defaultEditorId}`);
  if (settings.terminal?.shell) parts.push(`Shell: ${settings.terminal.shell}`);
  if (settings.defaultWorkspaceId) parts.push(`Workspace mặc định: ${settings.defaultWorkspaceId}`);
  return parts;
}

export function describeUnavailableTool(tool: UnavailableToolDto): string {
  const kind = tool.kind === 'editor' ? 'Editor' : 'Shell';
  const name = tool.name ?? tool.ref;
  return `${kind} ${name}: ${describeEditorReason(tool.reason)}`;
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
  if (values.name.trim() === '') errors.name = 'Nhập tên editor.';
  else if (values.name.trim().length > 100) errors.name = 'Tên editor tối đa 100 ký tự.';
  if (values.executable.trim() === '') errors.executable = 'Nhập đường dẫn hoặc tên chương trình.';
  const args = parseArgs(values.argsText);
  if (args.length > 0 || values.argsText.trim() !== '') {
    if (!args.some((arg) => arg.includes('{file}'))) {
      errors.args = 'Cần có ít nhất một đối số chứa {file}.';
    } else if (
      args.some((arg) =>
        [...arg.matchAll(/\{([^{}]*)\}/g)].some(
          (match) => match[1] !== 'file' && match[1] !== 'line',
        ),
      )
    ) {
      errors.args = 'Chỉ hỗ trợ hai chỗ giữ chỗ {file} và {line}.';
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
  if (editor.available === null) return { tone: 'unknown', label: 'Chưa kiểm tra' };
  if (editor.available) return { tone: 'ok', label: 'Sẵn sàng' };
  return {
    tone: 'bad',
    label: `Không khả dụng: ${describeEditorReason(editor.unavailableReason)}`,
  };
}

// --- Backup & restore -----------------------------------------------------------------------

/** The server refuses bodies above this size (docs/18). */
export const MAX_SNAPSHOT_BYTES = 34 * 1024 * 1024;

export const ENV_OVERRIDE_WARNING =
  'Biến môi trường ghi trực tiếp trong action hoặc làm override của workspace member mà không đánh dấu secret sẽ nằm trong tệp xuất ở dạng văn bản thường, kể cả khi xuất “không secret”. Hãy chuyển giá trị nhạy cảm vào Environment profile và đánh dấu secret.';

export const SECRET_EXPORT_CONSEQUENCE =
  'Tệp sẽ chứa giá trị secret thật dạng văn bản thường: ai đọc được tệp là đọc được chúng. Không commit, không gửi, không lưu lâu. Việc xuất được ghi audit.';

export const RESTORE_REPLACE_TEXT =
  'Khôi phục THAY THẾ TOÀN BỘ cấu hình hiện tại (không gộp). Lịch sử execution, log, sự kiện và metric không bị đụng tới.';

export function secretsModeText(mode: SecretsModeDto | null): string {
  switch (mode) {
    case 'none':
      return 'Không có giá trị secret';
    case 'plaintext':
      return 'Có secret dạng văn bản thường';
    case 'encrypted':
      return 'Secret được mã hóa bằng khóa của portal';
    default:
      return 'Không rõ';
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
      error: `Tệp lớn hơn giới hạn ${formatBytes(MAX_SNAPSHOT_BYTES)} của portal.`,
    };
  }
  if (text.trim() === '') return { ok: false, error: 'Tệp trống.' };
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, error: 'Tệp không phải một snapshot (cần là đối tượng JSON).' };
    }
    return { ok: true, snapshot: value };
  } catch {
    return { ok: false, error: 'Tệp không phải JSON hợp lệ.' };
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
      ? 'Snapshot hợp lệ, có thể xem trước khôi phục.'
      : `Snapshot không dùng được${errors.length > 0 ? ` (${errors.length} lỗi)` : ''}.`,
    schemaText:
      report.schemaVersion === null
        ? 'Không đọc được phiên bản'
        : `Phiên bản ${report.schemaVersion}`,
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
  return `Tôi hiểu cấu hình hiện tại sẽ bị thay thế hoàn toàn bằng snapshot này${
    lost > 0 ? `, và ${lost} giá trị secret hiện có sẽ mất` : ''
  }.`;
}

export function secretImpactLines(impact: RestoreImpactDto): string[] {
  const { secrets } = impact;
  const lines = [`Secret hiện có: ${secrets.current}; snapshot định nghĩa: ${secrets.incoming}.`];
  if (secrets.retained > 0) {
    lines.push(
      `${secrets.retained} giá trị secret hiện có được giữ lại (cùng biến, snapshot không có giá trị).`,
    );
  }
  if (secrets.lost > 0) {
    lines.push(`${secrets.lost} giá trị secret hiện có sẽ MẤT sau khi khôi phục.`);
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
  if (args.expired) reasons.push('Bản xem trước đã hết hạn: bấm “Xem trước” lại.');
  if (!args.replaceAcknowledged) reasons.push('Tick xác nhận thay thế toàn bộ cấu hình.');
  if (args.requiresActiveRunsAcknowledgement && !args.activeRunsAcknowledged) {
    reasons.push('Tick xác nhận có execution/workflow run đang hoạt động.');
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

const TOKEN_REASON_TEXT: Record<string, string> = {
  unknown: 'Mã xác nhận không được nhận ra.',
  expired: 'Mã xác nhận đã hết hạn (chỉ hiệu lực 5 phút).',
  used: 'Mã xác nhận đã được dùng.',
  mismatch: 'Mã xác nhận thuộc về snapshot khác.',
};

/** Maps config export/validate/restore errors (docs/18 "Ánh xạ lỗi Config") to user wording. */
export function describeBackupError(error: unknown): BackupFailure {
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const details = error instanceof ApiClientError ? error.details : undefined;
  switch (errorDomainCode(error)) {
    case 'SNAPSHOT_INVALID': {
      const report = details?.report as ValidationReportDto | undefined;
      return {
        kind: 'snapshot-invalid',
        title: 'Snapshot không dùng được',
        description:
          'Chưa đổi gì. Xem các lỗi bên dưới (chỉ nêu bảng và vị trí, không có giá trị trong tệp).',
        ...(report ? { report } : {}),
        retryable: false,
      };
    }
    case 'CONFIRMATION_INVALID': {
      const reason = typeof details?.reason === 'string' ? details.reason : '';
      return {
        kind: 'token',
        title: 'Cần xem trước lại trước khi khôi phục',
        description: `${TOKEN_REASON_TEXT[reason] ?? 'Mã xác nhận không còn hiệu lực.'} Chưa đổi gì; bấm “Xem trước” để lấy mã mới.`,
        retryable: true,
      };
    }
    case 'CONFIRMATION_REQUIRED':
      return {
        kind: 'confirm-required',
        title: 'Cần xác nhận',
        description: 'Máy chủ yêu cầu xác nhận rõ ràng cho thao tác này. Chưa đổi gì.',
        retryable: false,
      };
    case 'ACTIVE_RUNS': {
      const executions = typeof details?.executions === 'number' ? details.executions : 0;
      const workflowRuns = typeof details?.workflowRuns === 'number' ? details.workflowRuns : 0;
      return {
        kind: 'active-runs',
        title: 'Đang có tiến trình chạy',
        description: `${executions} execution và ${workflowRuns} workflow run đang hoạt động. Đã xem trước lại: tick xác nhận execution/workflow run ở bước xem trước rồi khôi phục, hoặc đợi chúng xong. Chưa đổi gì.`,
        retryable: true,
      };
    }
    case 'RESTORE_FAILED': {
      const preRestoreBackup =
        typeof details?.preRestoreBackup === 'string' ? details.preRestoreBackup : undefined;
      const intact = details?.previousConfigurationIntact === true;
      return {
        kind: 'restore-failed',
        title: 'Khôi phục lỗi giữa chừng',
        description: intact
          ? `Dữ liệu cũ nguyên vẹn: mọi thay đổi đã được hoàn tác.${
              preRestoreBackup ? ` Bản sao cấu hình cũ: ${preRestoreBackup}.` : ''
            }`
          : `Khôi phục thất bại.${preRestoreBackup ? ` Bản sao cấu hình cũ: ${preRestoreBackup}.` : ''} Kiểm tra lại cấu hình.`,
        intact,
        ...(preRestoreBackup ? { preRestoreBackup } : {}),
        retryable: true,
      };
    }
    case 'BACKUP_WRITE_FAILED':
      return {
        kind: 'write-failed',
        title: 'Không ghi được bản sao lưu',
        description:
          'Không ghi được file sao lưu (hoặc bản sao trước khi khôi phục) nên chưa đổi gì. Kiểm tra dung lượng và quyền ghi của thư mục backup.',
        retryable: true,
      };
    case 'BACKUP_NOT_FOUND':
      return {
        kind: 'not-found',
        title: 'Không tìm thấy bản sao lưu',
        description: 'Tệp đã bị xóa hoặc tên không đúng. Làm mới danh sách.',
        retryable: false,
      };
    case 'PAYLOAD_TOO_LARGE':
      return {
        kind: 'too-large',
        title: 'Snapshot quá lớn',
        description: `Vượt giới hạn ${formatBytes(MAX_SNAPSHOT_BYTES)}. Chưa đổi gì.`,
        retryable: false,
      };
    default:
      return { kind: 'other', title: 'Thao tác thất bại', description: message, retryable: false };
  }
}
