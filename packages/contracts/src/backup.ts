import { z } from 'zod';

/** Snapshot format version understood by this build. */
export const CONFIG_SNAPSHOT_SCHEMA_VERSION = 1;
export const CONFIG_SNAPSHOT_FORMAT = 'dwp-config-snapshot';

export const SecretsModeSchema = z.enum(['none', 'plaintext', 'encrypted']);

/**
 * A configuration snapshot. `data` maps each configuration table to its rows (column names as in
 * the database; JSON columns hold parsed JSON). Execution history, logs and events are never
 * part of it (`excludes` says so). Rows are validated by the server, not by this schema.
 */
export const ConfigSnapshotSchema = z.object({
  format: z.literal(CONFIG_SNAPSHOT_FORMAT),
  schemaVersion: z.number().int(),
  exportedAt: z.string(),
  /** `none` unless the export explicitly opted in to secrets. */
  secrets: SecretsModeSchema,
  excludes: z.array(z.string()),
  data: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  checksum: z.string(),
});

// --- requests -----------------------------------------------------------------------------------

/** Query of `GET /config/export`. Secrets need both flags: opting in is explicit and audited. */
export const ConfigExportQuerySchema = z.object({
  includeSecrets: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  confirm: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

/** Body of `POST /config/validate` and `POST /config/restore/preview`. */
export const ConfigSnapshotBodySchema = z.object({ snapshot: z.unknown() });

/**
 * Body of `POST /config/restore`. `token` comes from the preview of the same snapshot;
 * `acknowledgeActiveRuns` must be true to restore while executions or workflow runs are active.
 */
export const RestoreConfigRequestSchema = z.object({
  snapshot: z.unknown(),
  token: z.string().min(1),
  acknowledgeActiveRuns: z.boolean().optional(),
});

export const BackupFileNameParamSchema = z.object({
  name: z.string().regex(/^(backup|pre-restore)-[A-Za-z0-9TZ._-]+\.json$/),
});

// --- DTOs ---------------------------------------------------------------------------------------

export const ValidationReportDtoSchema = z.object({
  valid: z.boolean(),
  schemaVersion: z.number().int().nullable(),
  secrets: SecretsModeSchema.nullable(),
  /** Rows per table. Empty when the structure could not be read. */
  counts: z.record(z.string(), z.number().int()),
  warnings: z.array(z.string()),
  /** Never contain values from the snapshot (a secret cannot leak through an error). */
  errors: z.array(z.string()),
});

export const RestoreImpactDtoSchema = z.object({
  /** Rows in the live configuration that will be replaced. */
  current: z.record(z.string(), z.number().int()),
  /** Rows the snapshot will put in their place. */
  incoming: z.record(z.string(), z.number().int()),
  secrets: z.object({
    /** Stored secret values today. */
    current: z.number().int(),
    /** Secret variables the snapshot defines. */
    incoming: z.number().int(),
    /** Existing secret values kept because the snapshot has the same variable without a value. */
    retained: z.number().int(),
    /** Existing secret values that will be gone after the restore. */
    lost: z.number().int(),
  }),
});

export const RestorePreviewDtoSchema = z.object({
  /** Single-use confirmation, bound to this snapshot (checksum) and short-lived. */
  token: z.string(),
  expiresAt: z.number().int(),
  checksum: z.string(),
  report: ValidationReportDtoSchema,
  impact: RestoreImpactDtoSchema,
  /** Human-readable consequences the user confirms by restoring. */
  consequences: z.array(z.string()),
  activeRuns: z.object({
    executions: z.number().int(),
    workflowRuns: z.number().int(),
  }),
  /** True when active runs exist: the restore request must set `acknowledgeActiveRuns`. */
  requiresActiveRunsAcknowledgement: z.boolean(),
});

export const RestoreResultDtoSchema = z.object({
  restoredAt: z.number().int(),
  counts: z.record(z.string(), z.number().int()),
  retainedSecrets: z.number().int(),
  /** The automatic copy of the previous configuration written before replacing it. */
  preRestoreBackup: z.string(),
  warnings: z.array(z.string()),
});

export const BackupFileDtoSchema = z.object({
  name: z.string(),
  kind: z.enum(['backup', 'pre-restore']),
  sizeBytes: z.number().int(),
  createdAt: z.number().int(),
});

export const BackupFileListDtoSchema = z.object({ backups: z.array(BackupFileDtoSchema) });

export type SecretsModeDto = z.infer<typeof SecretsModeSchema>;
export type ConfigSnapshotDto = z.infer<typeof ConfigSnapshotSchema>;
export type ConfigExportQuery = z.infer<typeof ConfigExportQuerySchema>;
export type RestoreConfigRequest = z.infer<typeof RestoreConfigRequestSchema>;
export type ValidationReportDto = z.infer<typeof ValidationReportDtoSchema>;
export type RestoreImpactDto = z.infer<typeof RestoreImpactDtoSchema>;
export type RestorePreviewDto = z.infer<typeof RestorePreviewDtoSchema>;
export type RestoreResultDto = z.infer<typeof RestoreResultDtoSchema>;
export type BackupFileDto = z.infer<typeof BackupFileDtoSchema>;
export type BackupFileListDto = z.infer<typeof BackupFileListDtoSchema>;

/** Stable `details.errorCode` of the backup, export and restore routes. */
export const BackupErrorCodeSchema = z.enum([
  'SNAPSHOT_INVALID',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_REQUIRED',
  'ACTIVE_RUNS',
  'RESTORE_FAILED',
  'BACKUP_NOT_FOUND',
  'BACKUP_WRITE_FAILED',
]);
export type BackupErrorCode = z.infer<typeof BackupErrorCodeSchema>;
