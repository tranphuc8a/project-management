import { z } from 'zod';

/** A variable name: non-empty, no "=" and no NUL (same rule as the core resolver). */
export const EnvKeySchema = z
  .string()
  .min(1)
  .max(256)
  .refine((key) => key.trim() !== '' && !key.includes('=') && !key.includes('\0'), {
    message: 'A variable key must be non-empty and contain no "=" or NUL.',
  });

export const EnvValueSchema = z
  .string()
  .max(32_768)
  .refine((value) => !value.includes('\0'), { message: 'A value must not contain NUL.' });

export const EnvLayerKindSchema = z.enum([
  'host',
  'project',
  'profile',
  'workspace',
  'envFile',
  'action',
  'run',
]);

export const EnvProfileScopeSchema = z.enum(['global', 'project', 'workspace', 'action']);
export const EnvScopedKindSchema = z.enum(['project', 'workspace', 'action']);

export const EnvProfileIdParamSchema = z.object({ profileId: z.string().min(1) });
export const EnvVariableParamSchema = z.object({
  profileId: z.string().min(1),
  key: EnvKeySchema,
});
export const EnvScopedParamSchema = z.object({
  scope: EnvScopedKindSchema,
  scopeId: z.string().min(1),
});

// --- requests ---------------------------------------------------------------------------------

export const CreateEnvProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: z.string().trim().min(1).max(40).optional(),
  parentId: z.string().min(1).nullable().optional(),
  description: z.string().max(1000).optional(),
  envFiles: z.array(z.string().min(1).max(1024)).max(50).optional(),
});

export const UpdateEnvProfileSchema = CreateEnvProfileSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one profile field must be provided.',
);

export const SetEnvVariableSchema = z.object({
  key: EnvKeySchema,
  /** Omit to keep the stored value (for example when only toggling flags); null clears it. */
  value: EnvValueSchema.nullable().optional(),
  secret: z.boolean().optional(),
  required: z.boolean().optional(),
});

export const ReplaceEnvVariablesSchema = z.object({
  variables: z.array(SetEnvVariableSchema).max(1000),
});

export const SelectActionEnvProfileSchema = z.object({
  profileId: z.string().min(1).nullable(),
});

export const EnvPreviewRequestSchema = z.object({
  actionId: z.string().min(1),
  workspaceId: z.string().min(1).optional(),
  /** One-off values (highest precedence), as for a run with overrides. */
  overrides: z.record(EnvKeySchema, EnvValueSchema).optional(),
});

export const RevealSecretRequestSchema = z.object({ key: EnvKeySchema });

/** Body of `POST /env-profiles/:profileId/secrets/:key/reveal`: the caller must opt in explicitly. */
export const RevealSecretConfirmSchema = z.object({ confirm: z.boolean().optional() });

/** Body of `PUT /env-profiles/:profileId/variables/:key` (the key comes from the path). */
export const SetEnvVariableBodySchema = SetEnvVariableSchema.omit({ key: true });

/** Body of `POST /actions/:actionId/env-preview`. */
export const EnvActionPreviewBodySchema = EnvPreviewRequestSchema.omit({ actionId: true });
export const EnvActionPreviewQuerySchema = EnvPreviewRequestSchema.pick({ workspaceId: true });

const BooleanQuerySchema = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const EnvHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export const EnvSecretAuditQuerySchema = z.object({
  profileId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export const EnvExportQuerySchema = z.object({
  /** Secrets are omitted unless the caller explicitly opts in. */
  includeSecrets: BooleanQuerySchema,
  /** Must also be true when `includeSecrets` is: exporting plaintext secrets is audited. */
  confirm: BooleanQuerySchema,
});

// --- DTOs -------------------------------------------------------------------------------------

export const EnvProfileDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  parentId: z.string().nullable(),
  scope: EnvProfileScopeSchema,
  scopeId: z.string().nullable(),
  description: z.string(),
  envFiles: z.array(z.string()),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

/** `value` is always null for a secret: ordinary views never carry secret values. */
export const EnvVariableDtoSchema = z.object({
  key: z.string(),
  value: z.string().nullable(),
  secret: z.boolean(),
  required: z.boolean(),
  hasValue: z.boolean(),
  updatedAt: z.number().int(),
});

export const EnvProfileDetailDtoSchema = EnvProfileDtoSchema.extend({
  variables: z.array(EnvVariableDtoSchema),
  /** Profile ids from the root ancestor down to this profile. */
  chain: z.array(z.string()),
});

export const EnvKeySourceDtoSchema = z.object({
  layer: EnvLayerKindSchema,
  label: z.string(),
});

export const EnvPreviewVariableDtoSchema = z.object({
  key: z.string(),
  /** Masked for secrets. */
  value: z.string(),
  secret: z.boolean(),
  required: z.boolean(),
  source: EnvKeySourceDtoSchema,
});

export const EnvPreviewDtoSchema = z.object({
  variables: z.array(EnvPreviewVariableDtoSchema),
  /** Required keys that have no value; running the action would be refused. */
  missingRequired: z.array(z.string()),
  /** Non-fatal notes, for example env files that do not exist. Never contain values. */
  warnings: z.array(z.string()),
});

export const RevealSecretResponseSchema = z.object({
  key: z.string(),
  value: z.string(),
});

export const EnvHistoryEntryDtoSchema = z.object({
  id: z.string(),
  profileId: z.string(),
  reason: z.string(),
  changedAt: z.number().int(),
  snapshot: z.unknown(),
});

export const EnvSecretAuditEntryDtoSchema = z.object({
  id: z.string(),
  profileId: z.string(),
  key: z.string(),
  action: z.enum(['reveal', 'export']),
  actor: z.string(),
  occurredAt: z.number().int(),
});

// --- export / import --------------------------------------------------------------------------

export const ENV_PROFILE_EXPORT_FORMAT = 'dwp-env-profile';

export const EnvProfileExportVariableSchema = z.object({
  key: EnvKeySchema,
  /** Null for secrets unless the export opted in to include them. */
  value: EnvValueSchema.nullable(),
  secret: z.boolean(),
  required: z.boolean(),
});

export const EnvProfileExportSchema = z.object({
  format: z.literal(ENV_PROFILE_EXPORT_FORMAT),
  version: z.literal(1),
  name: z.string().trim().min(1).max(100),
  kind: z.string().max(40),
  description: z.string().max(1000),
  envFiles: z.array(z.string().max(1024)).max(50),
  /** Parent is referenced by name and must exist in the importing portal. */
  parentName: z.string().nullable(),
  includesSecrets: z.boolean(),
  variables: z.array(EnvProfileExportVariableSchema).max(1000),
});

export const ImportEnvProfileSchema = z.object({
  data: EnvProfileExportSchema,
  /** `fail` reports the name conflict; `rename` imports under a free "name (n)". */
  onConflict: z.enum(['fail', 'rename']).default('fail'),
});

export const EnvironmentErrorCodeSchema = z.enum([
  'ENV_PROFILE_NOT_FOUND',
  'ENV_VARIABLE_NOT_FOUND',
  'ENV_PROFILE_NAME_CONFLICT',
  'ENV_INHERITANCE_CYCLE',
  'ENV_REQUIRED_MISSING',
  'ENV_INVALID',
  'ENV_SECRET_UNREADABLE',
  'ENV_IMPORT_INVALID',
]);

export type EnvLayerKindDto = z.infer<typeof EnvLayerKindSchema>;
export type EnvProfileScopeDto = z.infer<typeof EnvProfileScopeSchema>;
export type CreateEnvProfileRequest = z.infer<typeof CreateEnvProfileSchema>;
export type UpdateEnvProfileRequest = z.infer<typeof UpdateEnvProfileSchema>;
export type SetEnvVariableRequest = z.infer<typeof SetEnvVariableSchema>;
export type ReplaceEnvVariablesRequest = z.infer<typeof ReplaceEnvVariablesSchema>;
export type SelectActionEnvProfileRequest = z.infer<typeof SelectActionEnvProfileSchema>;
export type EnvPreviewRequest = z.infer<typeof EnvPreviewRequestSchema>;
export type RevealSecretConfirm = z.infer<typeof RevealSecretConfirmSchema>;
export type RevealSecretRequest = z.infer<typeof RevealSecretRequestSchema>;
export type EnvExportQuery = z.infer<typeof EnvExportQuerySchema>;
export type EnvProfileDto = z.infer<typeof EnvProfileDtoSchema>;
export type EnvVariableDto = z.infer<typeof EnvVariableDtoSchema>;
export type EnvProfileDetailDto = z.infer<typeof EnvProfileDetailDtoSchema>;
export type EnvKeySourceDto = z.infer<typeof EnvKeySourceDtoSchema>;
export type EnvPreviewVariableDto = z.infer<typeof EnvPreviewVariableDtoSchema>;
export type EnvPreviewDto = z.infer<typeof EnvPreviewDtoSchema>;
export type RevealSecretResponse = z.infer<typeof RevealSecretResponseSchema>;
export type EnvHistoryEntryDto = z.infer<typeof EnvHistoryEntryDtoSchema>;
export type EnvSecretAuditEntryDto = z.infer<typeof EnvSecretAuditEntryDtoSchema>;
export type EnvProfileExport = z.infer<typeof EnvProfileExportSchema>;
export type EnvProfileExportVariable = z.infer<typeof EnvProfileExportVariableSchema>;
export type ImportEnvProfileRequest = z.infer<typeof ImportEnvProfileSchema>;
export type EnvironmentErrorCode = z.infer<typeof EnvironmentErrorCodeSchema>;
