import type {
  EnvLayerKindDto,
  EnvPreviewDto,
  EnvProfileDto,
  EnvProfileExport,
  EnvVariableDto,
  ReplaceEnvVariablesRequest,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';

// Pure logic of the Environments screen (profiles, variable drafts, secret mask/reveal, preview
// rows, import/export, error mapping), kept apart from the components for unit tests.

export const MASK = '••••';
/** A revealed secret hides itself again after this long. */
export const REVEAL_TTL_MS = 10_000;
export const ENV_EXPORT_FORMAT = 'dwp-env-profile';

export const envLayerLabels: Record<EnvLayerKindDto, string> = {
  host: 'Máy chủ (host)',
  project: 'Project',
  profile: 'Profile',
  workspace: 'Workspace',
  envFile: 'File .env',
  action: 'Action',
  run: 'Override khi chạy',
};

export const PRECEDENCE_TEXT =
  'Thứ tự ưu tiên từ thấp đến cao: host < project < profile (cha → con) < workspace < file .env < action < override khi chạy. Lớp sau thắng lớp trước.';

export function layerLabel(layer: EnvLayerKindDto): string {
  return envLayerLabels[layer] ?? layer;
}

export function formatTimestamp(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN');
}

// --- Errors ---------------------------------------------------------------------------------

/** `details.errorCode` of a domain error (docs/16), if the server sent one. */
export function errorDomainCode(error: unknown): string | undefined {
  if (!(error instanceof ApiClientError)) return undefined;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export function cycleText(ids: readonly string[], nameOf: (id: string) => string): string {
  return ids.map(nameOf).join(' → ');
}

export type EnvFailure = { code: string | null; title: string; description: string };

/** Turns any API failure of the Environments endpoints into text a user can act on. */
export function describeEnvError(
  error: unknown,
  nameOf: (id: string) => string = (id) => id,
): EnvFailure {
  const code = errorDomainCode(error) ?? null;
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const details = error instanceof ApiClientError ? error.details : undefined;
  switch (code) {
    case 'ENV_PROFILE_NAME_CONFLICT':
      return {
        code,
        title: 'Tên profile đã tồn tại',
        description: 'Đã có profile cùng tên. Chọn tên khác (khi nhập tệp: bật “Đổi tên tự động”).',
      };
    case 'ENV_INHERITANCE_CYCLE': {
      const cycle = stringList(details?.cycle);
      return {
        code,
        title: 'Kế thừa tạo chu trình',
        description: `Profile không thể kế thừa vòng tròn${
          cycle.length > 0 ? `: ${cycleText(cycle, nameOf)}` : ''
        }. Chọn profile cha khác.`,
      };
    }
    case 'ENV_REQUIRED_MISSING': {
      const keys = stringList(details?.keys);
      return {
        code,
        title: 'Thiếu biến bắt buộc',
        description: `${keys.length > 0 ? `Thiếu: ${keys.join(', ')}. ` : ''}Hãy nhập giá trị cho các biến này.`,
      };
    }
    case 'ENV_SECRET_UNREADABLE':
      return {
        code,
        title: 'Không đọc được secret',
        description:
          'Secret không giải mã được (khóa mã hóa đã đổi hoặc bị mất). Nhập lại giá trị secret rồi lưu.',
      };
    case 'ENV_IMPORT_INVALID':
      return { code, title: 'Tệp nhập không hợp lệ', description: message };
    case 'ENV_INVALID':
      return { code, title: 'Dữ liệu biến không hợp lệ', description: message };
    case 'ENV_PROFILE_NOT_FOUND':
    case 'ENV_VARIABLE_NOT_FOUND':
      return {
        code,
        title: 'Không còn tồn tại',
        description:
          'Profile hoặc biến này đã bị xóa. Làm mới danh sách để xem trạng thái mới nhất.',
      };
    default:
      if (error instanceof ApiClientError && error.status === 404) {
        return {
          code,
          title: 'Không còn tồn tại',
          description: 'Mục này đã bị xóa. Làm mới danh sách để xem trạng thái mới nhất.',
        };
      }
      return { code, title: 'Thao tác thất bại', description: message };
  }
}

/**
 * Text for a run that the server refused or could not prepare: a missing required variable is
 * a 422 that created no execution, and must read as that, not as a generic failure.
 */
export function describeRunError(error: unknown): string {
  const code = errorDomainCode(error);
  if (code === 'ENV_REQUIRED_MISSING') {
    const keys = stringList(error instanceof ApiClientError ? error.details?.keys : undefined);
    return `Không chạy được: thiếu biến môi trường bắt buộc${
      keys.length > 0 ? ` ${keys.join(', ')}` : ''
    }. Chưa có execution nào được tạo. Nhập giá trị trong Environments hoặc chọn env profile cho action rồi chạy lại.`;
  }
  if (code === 'ENV_INHERITANCE_CYCLE') {
    return 'Không chạy được: env profile của action kế thừa vòng tròn. Sửa profile cha trong Environments rồi chạy lại.';
  }
  if (code === 'ENV_SECRET_UNREADABLE') {
    return 'Không chạy được: một secret không giải mã được. Nhập lại giá trị secret trong Environments rồi chạy lại.';
  }
  if (code === 'ENV_INVALID') {
    return `Không chạy được: cấu hình biến môi trường không hợp lệ. ${
      error instanceof Error ? error.message : ''
    }`.trim();
  }
  return error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
}

// --- Profiles and inheritance ---------------------------------------------------------------

export type ProfileNode = {
  profile: EnvProfileDto;
  depth: number;
  childCount: number;
  parentName: string | null;
};

/** Profiles ordered as a tree (parents first, siblings by name) with their depth. */
export function profileTree(profiles: readonly EnvProfileDto[]): ProfileNode[] {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const children = new Map<string | null, EnvProfileDto[]>();
  for (const profile of profiles) {
    const parent = profile.parentId && byId.has(profile.parentId) ? profile.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), profile]);
  }
  const byName = (a: EnvProfileDto, b: EnvProfileDto) => a.name.localeCompare(b.name, 'vi');
  const result: ProfileNode[] = [];
  const seen = new Set<string>();
  const visit = (profile: EnvProfileDto, depth: number) => {
    if (seen.has(profile.id)) return;
    seen.add(profile.id);
    const kids = (children.get(profile.id) ?? []).slice().sort(byName);
    result.push({
      profile,
      depth,
      childCount: kids.length,
      parentName: profile.parentId ? (byId.get(profile.parentId)?.name ?? null) : null,
    });
    for (const kid of kids) visit(kid, depth + 1);
  };
  for (const root of (children.get(null) ?? []).slice().sort(byName)) visit(root, 0);
  // Profiles inside a cycle are unreachable from a root: still list them.
  for (const profile of profiles) visit(profile, 0);
  return result;
}

export function descendantIds(profiles: readonly EnvProfileDto[], profileId: string): Set<string> {
  const result = new Set<string>();
  const queue = [profileId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const profile of profiles) {
      if (profile.parentId === current && !result.has(profile.id)) {
        result.add(profile.id);
        queue.push(profile.id);
      }
    }
  }
  return result;
}

/**
 * The chain `profile → parent → … → profile` that making `parentId` the parent of `profileId`
 * would close, or null when it is fine. For a new profile (no id yet) it can never cycle.
 */
export function wouldCreateCycle(
  profiles: readonly EnvProfileDto[],
  profileId: string | null,
  parentId: string | null,
): string[] | null {
  if (!profileId || !parentId) return null;
  if (parentId === profileId) return [profileId, profileId];
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const path = [profileId, parentId];
  const visited = new Set<string>([parentId]);
  let current = byId.get(parentId)?.parentId ?? null;
  while (current) {
    path.push(current);
    if (current === profileId) return path;
    if (visited.has(current)) return null;
    visited.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return null;
}

export type ProfileFormValues = {
  name: string;
  kind: string;
  parentId: string | null;
  description: string;
  envFilesText: string;
};

export const emptyProfileForm: ProfileFormValues = {
  name: '',
  kind: '',
  parentId: null,
  description: '',
  envFilesText: '',
};

export function formFromProfile(profile: EnvProfileDto): ProfileFormValues {
  return {
    name: profile.name,
    kind: profile.kind,
    parentId: profile.parentId,
    description: profile.description,
    envFilesText: profile.envFiles.join('\n'),
  };
}

export function parseEnvFiles(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export type ProfileFormErrors = Partial<
  Record<'name' | 'kind' | 'description' | 'envFiles', string>
>;

export function validateProfileForm(values: ProfileFormValues): ProfileFormErrors {
  const errors: ProfileFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = 'Nhập tên profile.';
  else if (name.length > 100) errors.name = 'Tên tối đa 100 ký tự.';
  if (values.kind.trim().length > 40) errors.kind = 'Loại tối đa 40 ký tự.';
  if (values.description.length > 1000) errors.description = 'Mô tả tối đa 1000 ký tự.';
  const files = parseEnvFiles(values.envFilesText);
  if (files.length > 50) errors.envFiles = 'Tối đa 50 file .env.';
  else if (files.some((file) => file.length > 1024))
    errors.envFiles = 'Mỗi đường dẫn tối đa 1024 ký tự.';
  return errors;
}

/** Only what changed (an update body must not be empty); null when nothing changed. */
export function profilePatch(values: ProfileFormValues, original: EnvProfileDto) {
  const patch: {
    name?: string;
    kind?: string;
    parentId?: string | null;
    description?: string;
    envFiles?: string[];
  } = {};
  if (values.name.trim() !== original.name) patch.name = values.name.trim();
  if (values.kind.trim() && values.kind.trim() !== original.kind) patch.kind = values.kind.trim();
  if (values.parentId !== original.parentId) patch.parentId = values.parentId;
  if (values.description !== original.description) patch.description = values.description;
  const files = parseEnvFiles(values.envFilesText);
  if (files.join('\n') !== original.envFiles.join('\n')) patch.envFiles = files;
  return Object.keys(patch).length > 0 ? patch : null;
}

export function profileCreateRequest(values: ProfileFormValues) {
  const request: {
    name: string;
    kind?: string;
    parentId?: string | null;
    description?: string;
    envFiles?: string[];
  } = { name: values.name.trim() };
  if (values.kind.trim()) request.kind = values.kind.trim();
  if (values.parentId) request.parentId = values.parentId;
  if (values.description) request.description = values.description;
  const files = parseEnvFiles(values.envFilesText);
  if (files.length > 0) request.envFiles = files;
  return request;
}

// --- Variable drafts ------------------------------------------------------------------------

export type VarRow = {
  id: number;
  key: string;
  value: string;
  secret: boolean;
  required: boolean;
  /** The variable exists on the server: its key is fixed and a secret's value is not known. */
  persisted: boolean;
  hasValue: boolean;
  originalSecret: boolean;
  /** For a persisted secret the stored value stays untouched until the user types a new one. */
  valueTouched: boolean;
};

export function rowsFromVariables(variables: readonly EnvVariableDto[]): VarRow[] {
  return variables.map((variable, index) => ({
    id: index + 1,
    key: variable.key,
    value: variable.secret ? '' : (variable.value ?? ''),
    secret: variable.secret,
    required: variable.required,
    persisted: true,
    hasValue: variable.hasValue,
    originalSecret: variable.secret,
    valueTouched: false,
  }));
}

export function newRow(id: number): VarRow {
  return {
    id,
    key: '',
    value: '',
    secret: false,
    required: false,
    persisted: false,
    hasValue: false,
    originalSecret: false,
    valueTouched: false,
  };
}

export type RowErrors = Record<number, { key?: string; value?: string }>;

export function validateRows(rows: readonly VarRow[]): RowErrors {
  const errors: RowErrors = {};
  const seen = new Map<string, number>();
  for (const row of rows) {
    const key = row.key;
    const rowErrors: { key?: string; value?: string } = {};
    if (key.trim() === '') rowErrors.key = 'Nhập tên biến.';
    else if (key.includes('=')) rowErrors.key = 'Tên biến không được chứa dấu “=”.';
    else if (key.includes('\0')) rowErrors.key = 'Tên biến không được chứa ký tự NUL.';
    else if (key.length > 256) rowErrors.key = 'Tên biến tối đa 256 ký tự.';
    else if (seen.has(key)) rowErrors.key = `Trùng tên biến “${key}”.`;
    else seen.set(key, row.id);
    if (row.value.includes('\0')) rowErrors.value = 'Giá trị không được chứa ký tự NUL.';
    else if (row.value.length > 32_768) rowErrors.value = 'Giá trị tối đa 32.768 ký tự.';
    if (rowErrors.key || rowErrors.value) errors[row.id] = rowErrors;
  }
  return errors;
}

/**
 * Body of `PUT /variables`. A stored secret the user did not retype omits `value` (the server
 * keeps it); an empty value on a required variable is sent as null (a value the run must supply).
 */
export function toReplaceRequest(rows: readonly VarRow[]): ReplaceEnvVariablesRequest {
  return {
    variables: rows.map((row) => {
      // A stored secret can only become a plain variable together with a new value: a request
      // with `secret: false` and no `value` is never produced (the server would refuse it).
      const secret = row.secret || (isStoredSecret(row) && !hasNewValue(row));
      const variable: ReplaceEnvVariablesRequest['variables'][number] = {
        key: row.key,
        secret,
        required: row.required,
      };
      const keepStored = isStoredSecret(row) && !row.valueTouched;
      if (!keepStored) variable.value = row.value === '' && row.required ? null : row.value;
      return variable;
    }),
  };
}

/** The row is a secret that exists on the server (its plaintext is not known here). */
export function isStoredSecret(row: VarRow): boolean {
  return row.persisted && row.originalSecret;
}

/** The user typed a replacement value for the row. */
export function hasNewValue(row: VarRow): boolean {
  return row.valueTouched && row.value !== '';
}

export const SECRET_TOGGLE_HINT =
  'Muốn chuyển thành biến thường, hãy nhập giá trị mới (nút Đổi) rồi tắt Secret.';

/**
 * Why the Secret switch of this row cannot be turned off yet, or null. A stored secret only
 * becomes a plain variable once a new value was typed; its old value is never exposed.
 */
export function secretToggleBlockReason(row: VarRow): string | null {
  return row.secret && isStoredSecret(row) && !hasNewValue(row) ? SECRET_TOGGLE_HINT : null;
}

/** A stored secret that will be saved as a plain variable (value shown from then on). */
export function isDeclassified(row: VarRow): boolean {
  return isStoredSecret(row) && !row.secret && hasNewValue(row);
}

export const DECLASSIFY_TEXT =
  'Giá trị sẽ hiển thị ở danh sách, giải biến, lịch sử và xuất tệp, không còn che và không ghi audit.';

export type SaveImpact = {
  removed: number;
  removedSecrets: number;
  overwrittenSecrets: number;
  declassified: number;
};

/** What a save destroys compared with the saved rows: removed variables and overwritten secrets. */
export function saveImpact(baseline: readonly VarRow[], rows: readonly VarRow[]): SaveImpact {
  const current = new Map(rows.filter((row) => row.persisted).map((row) => [row.key, row]));
  let removed = 0;
  let removedSecrets = 0;
  for (const row of baseline) {
    if (current.has(row.key)) continue;
    removed += 1;
    if (row.originalSecret) removedSecrets += 1;
  }
  const kept = rows.filter(
    (row) => row.secret && isStoredSecret(row) && row.hasValue && hasNewValue(row),
  );
  return {
    removed,
    removedSecrets,
    overwrittenSecrets: kept.length,
    declassified: rows.filter(isDeclassified).length,
  };
}

export function needsSaveConfirmation(impact: SaveImpact): boolean {
  return impact.removed > 0 || impact.overwrittenSecrets > 0 || impact.declassified > 0;
}

/** Lines of the save confirmation, each naming a concrete consequence. */
export function saveImpactLines(impact: SaveImpact): string[] {
  const lines: string[] = [];
  if (impact.removed > 0) {
    lines.push(`Lưu sẽ xóa vĩnh viễn ${impact.removed} biến (${impact.removedSecrets} secret).`);
  }
  if (impact.overwrittenSecrets > 0) {
    lines.push(
      `Giá trị cũ của ${impact.overwrittenSecrets} secret sẽ bị ghi đè và không thể khôi phục.`,
    );
  }
  if (impact.declassified > 0) {
    lines.push(`${impact.declassified} secret sẽ thành biến thường. ${DECLASSIFY_TEXT}`);
  }
  return lines;
}

export function rowsFingerprint(rows: readonly VarRow[]): string {
  return JSON.stringify(rows);
}

/** A saved secret can be revealed only while its draft matches what the server stores. */
export function canReveal(row: VarRow): boolean {
  return row.persisted && row.originalSecret && row.secret && row.hasValue && !row.valueTouched;
}

// --- Secret mask / reveal -------------------------------------------------------------------

export type RevealedMap = Readonly<Record<string, { value: string; expiresAt: number }>>;

export function revealKey(profileId: string, key: string): string {
  return `${profileId}\u0000${key}`;
}

export function withRevealed(
  map: RevealedMap,
  id: string,
  value: string,
  now: number,
  ttlMs = REVEAL_TTL_MS,
): RevealedMap {
  return { ...map, [id]: { value, expiresAt: now + ttlMs } };
}

export function withoutRevealed(map: RevealedMap, id: string): RevealedMap {
  if (!(id in map)) return map;
  return Object.fromEntries(Object.entries(map).filter(([key]) => key !== id));
}

/** Drops every revealed value whose time is up; returns the same object when nothing expired. */
export function pruneRevealed(map: RevealedMap, now: number): RevealedMap {
  const live = Object.entries(map).filter(([, entry]) => entry.expiresAt > now);
  return live.length === Object.keys(map).length ? map : Object.fromEntries(live);
}

export function revealSecondsLeft(map: RevealedMap, id: string, now: number): number {
  const entry = map[id];
  return entry ? Math.max(0, Math.ceil((entry.expiresAt - now) / 1000)) : 0;
}

/** What a secret shows: the mask, or the value while it is revealed. */
export function secretDisplay(row: Pick<VarRow, 'hasValue'>, revealed: string | undefined): string {
  if (revealed !== undefined) return revealed;
  return row.hasValue ? MASK : '';
}

export const REVEAL_AUDIT_TEXT =
  'Việc xem giá trị được ghi vào nhật ký audit (ai xem, khi nào, khóa nào; không ghi giá trị).';

// --- Preview --------------------------------------------------------------------------------

export type PreviewRow = {
  key: string;
  value: string;
  secret: boolean;
  required: boolean;
  missing: boolean;
  layer: EnvLayerKindDto | null;
  sourceText: string;
};

/** Missing required keys first (they block the run), then the resolved variables in server order. */
export function previewRows(preview: EnvPreviewDto): PreviewRow[] {
  const resolved = new Set(preview.variables.map((variable) => variable.key));
  const missing: PreviewRow[] = preview.missingRequired
    .filter((key) => !resolved.has(key))
    .map((key) => ({
      key,
      value: '',
      secret: false,
      required: true,
      missing: true,
      layer: null,
      sourceText: 'Chưa có giá trị ở lớp nào',
    }));
  const rows: PreviewRow[] = preview.variables.map((variable) => ({
    key: variable.key,
    value: variable.value,
    secret: variable.secret,
    required: variable.required,
    missing: preview.missingRequired.includes(variable.key),
    layer: variable.source.layer,
    sourceText: `${layerLabel(variable.source.layer)} · ${variable.source.label}`,
  }));
  return [...missing, ...rows];
}

// --- History --------------------------------------------------------------------------------

export type SnapshotVariable = { key: string; display: string; secret: boolean; required: boolean };

/**
 * A readable summary of a history snapshot. Secrets always read as the mask, whatever the
 * snapshot holds, so even an unexpected payload cannot put a value on screen.
 */
export function summarizeSnapshot(snapshot: unknown): SnapshotVariable[] {
  if (typeof snapshot !== 'object' || snapshot === null) return [];
  const variables = (snapshot as { variables?: unknown }).variables;
  if (!Array.isArray(variables)) return [];
  const result: SnapshotVariable[] = [];
  for (const item of variables) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as { key?: unknown; value?: unknown; secret?: unknown; required?: unknown };
    if (typeof entry.key !== 'string') continue;
    const secret = entry.secret === true;
    result.push({
      key: entry.key,
      secret,
      required: entry.required === true,
      display: secret ? MASK : typeof entry.value === 'string' ? entry.value : '',
    });
  }
  return result;
}

export const historyReasonLabels: Record<string, string> = {
  create: 'Tạo profile',
  update: 'Sửa thông tin',
  variables: 'Sửa biến',
  delete: 'Xóa profile',
  import: 'Nhập từ tệp',
};

/** Reasons the backend records: `profile.created`, `variables.replaced`, `variable.set:KEY`, ... */
const reasonAliases: Record<string, string> = {
  'profile.created': 'create',
  'profile.updated': 'update',
  'profile.deleted': 'delete',
  'profile.imported': 'import',
  'variables.replaced': 'variables',
};

export function historyReasonLabel(reason: string): string {
  const alias = reasonAliases[reason] ?? reason;
  const known = historyReasonLabels[alias];
  if (known) return known;
  const single = /^variable\.(set|removed):(.+)$/.exec(reason);
  if (single) return `${single[1] === 'set' ? 'Đặt' : 'Xóa'} biến ${single[2]}`;
  return reason;
}

export const auditActionLabels: Record<'reveal' | 'export', string> = {
  reveal: 'Xem giá trị',
  export: 'Xuất kèm secret',
};

// --- Export / import ------------------------------------------------------------------------

export function exportFileName(name: string, includesSecrets: boolean): string {
  const slug =
    name
      .normalize('NFKD')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'profile';
  return `${slug}.env-profile${includesSecrets ? '.with-secrets' : ''}.json`;
}

export type ImportParse = { ok: true; data: EnvProfileExport } | { ok: false; error: string };

/** Light client-side check of an export file; the server validates it for real. */
export function parseImportText(text: string): ImportParse {
  if (!text.trim()) return { ok: false, error: 'Chọn tệp hoặc dán nội dung JSON.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Nội dung không phải JSON hợp lệ.' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'Tệp phải là một đối tượng JSON.' };
  }
  const data = parsed as Partial<EnvProfileExport>;
  if (data.format !== ENV_EXPORT_FORMAT) {
    return {
      ok: false,
      error: `Không phải tệp export của portal (format “${ENV_EXPORT_FORMAT}”).`,
    };
  }
  if (data.version !== 1) return { ok: false, error: 'Phiên bản tệp chưa được hỗ trợ.' };
  if (typeof data.name !== 'string' || data.name.trim() === '') {
    return { ok: false, error: 'Tệp thiếu tên profile.' };
  }
  if (!Array.isArray(data.variables)) return { ok: false, error: 'Tệp thiếu danh sách biến.' };
  return { ok: true, data: data as EnvProfileExport };
}

export function importSummary(data: EnvProfileExport): string {
  const secrets = data.variables.filter((variable) => variable.secret).length;
  return `${data.variables.length} biến (${secrets} secret)${
    data.parentName ? `, kế thừa từ “${data.parentName}”` : ''
  }`;
}
