import { z } from 'zod';

// --- application profile settings ---------------------------------------------------------------

export const AppProfileThemeSchema = z.enum(['light', 'dark', 'system']);
export const AppProfileDensitySchema = z.enum(['comfortable', 'compact']);
/** Interface language: Vietnamese, English, or follow the system language. */
export const AppProfileLanguageSchema = z.enum(['vi', 'en', 'system']);

/**
 * What an application profile stores. `defaultEditorId` and `terminal.shell` name tools: when
 * such a tool is not available the profile is still applied and the tool is reported (never
 * silently replaced).
 */
export const AppProfileSettingsSchema = z
  .object({
    theme: AppProfileThemeSchema.optional(),
    density: AppProfileDensitySchema.optional(),
    language: AppProfileLanguageSchema.optional(),
    defaultWorkspaceId: z.string().min(1).max(200).nullable().optional(),
    defaultEditorId: z.string().min(1).max(200).nullable().optional(),
    terminal: z
      .object({
        /** Executable (absolute path or command name) of the shell terminals start by default. */
        shell: z.string().min(1).max(1024).optional(),
        theme: z.string().min(1).max(100).optional(),
      })
      .strict()
      .optional(),
    shortcuts: z.record(z.string().min(1).max(100), z.string().min(1).max(100)).optional(),
    preferences: z
      .record(
        z.string().min(1).max(100),
        z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]),
      )
      .optional(),
  })
  .strict();

export const AppProfileNameSchema = z.string().trim().min(1).max(100);

export const AppProfileIdParamSchema = z.object({ profileId: z.string().min(1) });

export const CreateAppProfileSchema = z.object({
  name: AppProfileNameSchema,
  settings: AppProfileSettingsSchema.optional(),
});

export const UpdateAppProfileSchema = z
  .object({
    name: AppProfileNameSchema.optional(),
    settings: AppProfileSettingsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'At least one profile field must be provided.');

// --- tool availability --------------------------------------------------------------------------

export const ToolUnavailableReasonSchema = z.enum([
  'not_configured',
  'executable_not_found',
  'executable_not_runnable',
  'not_a_file',
]);

export const UnavailableToolDtoSchema = z.object({
  kind: z.enum(['editor', 'shell']),
  /** Editor id, or the shell executable as written in the profile. */
  ref: z.string(),
  name: z.string().nullable(),
  reason: ToolUnavailableReasonSchema,
});

export const AppProfileDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  settings: AppProfileSettingsSchema,
  isActive: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

export const AppProfileListDtoSchema = z.object({ profiles: z.array(AppProfileDtoSchema) });

/** Result of switching profiles: what took effect and which referenced tools cannot run. */
export const ProfileActivationDtoSchema = z.object({
  profile: AppProfileDtoSchema,
  /** Setting keys that were applied. */
  applied: z.array(z.string()),
  unavailable: z.array(UnavailableToolDtoSchema),
});

// --- external editors ---------------------------------------------------------------------------

export const EditorIdParamSchema = z.object({ editorId: z.string().min(1) });

const EditorExecutableSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((value) => !/[\0\r\n]/.test(value), 'The executable must not contain line breaks.');

/** One argument per entry; `{file}` (required at least once) and `{line}` are substituted. */
export const EditorArgsTemplateSchema = z
  .array(
    z
      .string()
      .max(1024)
      .refine((value) => !value.includes('\0'), 'No NUL in arguments.'),
  )
  .max(50)
  .refine((args) => args.some((arg) => arg.includes('{file}')), 'Include the {file} placeholder.')
  .refine(
    (args) =>
      args.every((arg) =>
        [...arg.matchAll(/\{([^{}]*)\}/g)].every(
          (match) => match[1] === 'file' || match[1] === 'line',
        ),
      ),
    'Only the {file} and {line} placeholders are supported.',
  );

export const CreateEditorConfigSchema = z.object({
  name: z.string().trim().min(1).max(100),
  executable: EditorExecutableSchema,
  argsTemplate: EditorArgsTemplateSchema.optional(),
});

export const UpdateEditorConfigSchema = CreateEditorConfigSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one editor field must be provided.',
);

export const EditorConfigDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  executable: z.string(),
  argsTemplate: z.array(z.string()),
  /** Result of the last check; null when the editor was never checked. */
  available: z.boolean().nullable(),
  unavailableReason: z.string().nullable(),
  availableCheckedAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

export const EditorConfigListDtoSchema = z.object({ editors: z.array(EditorConfigDtoSchema) });

export const EditorCheckDtoSchema = z.object({
  editorId: z.string(),
  name: z.string(),
  executable: z.string(),
  available: z.boolean(),
  /** Absolute path the executable resolved to; null when unavailable. */
  resolvedPath: z.string().nullable(),
  reason: ToolUnavailableReasonSchema.nullable(),
  checkedAt: z.number().int(),
});

export const EditorCheckListDtoSchema = z.object({ checks: z.array(EditorCheckDtoSchema) });

export type AppProfileSettingsDto = z.infer<typeof AppProfileSettingsSchema>;
export type CreateAppProfileRequest = z.infer<typeof CreateAppProfileSchema>;
export type UpdateAppProfileRequest = z.infer<typeof UpdateAppProfileSchema>;
export type UnavailableToolDto = z.infer<typeof UnavailableToolDtoSchema>;
export type AppProfileDto = z.infer<typeof AppProfileDtoSchema>;
export type AppProfileListDto = z.infer<typeof AppProfileListDtoSchema>;
export type ProfileActivationDto = z.infer<typeof ProfileActivationDtoSchema>;
export type CreateEditorConfigRequest = z.infer<typeof CreateEditorConfigSchema>;
export type UpdateEditorConfigRequest = z.infer<typeof UpdateEditorConfigSchema>;
export type EditorConfigDto = z.infer<typeof EditorConfigDtoSchema>;
export type EditorConfigListDto = z.infer<typeof EditorConfigListDtoSchema>;
export type EditorCheckDto = z.infer<typeof EditorCheckDtoSchema>;
export type EditorCheckListDto = z.infer<typeof EditorCheckListDtoSchema>;
