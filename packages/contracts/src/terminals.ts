import { z } from 'zod';
import type { ApiErrorCode } from './errors';

// --- limits -------------------------------------------------------------------------------------

export const TERMINAL_MIN_COLS = 1;
export const TERMINAL_MAX_COLS = 1000;
export const TERMINAL_MIN_ROWS = 1;
export const TERMINAL_MAX_ROWS = 500;
/** Largest text one input message may carry (characters; the host re-checks bytes). */
export const TERMINAL_MAX_INPUT_CHARS = 64 * 1024;

// --- shells and availability ----------------------------------------------------------------------

export const ShellUnavailableReasonSchema = z.enum([
  'executable_not_found',
  'not_a_file',
  'not_executable',
]);

export const DetectedShellDtoSchema = z.object({
  /** Display name, for example `bash`. */
  name: z.string(),
  /** Absolute path when found, otherwise the declared command. */
  executable: z.string(),
  available: z.boolean(),
  /** Why the shell cannot run; null when available. Nothing is substituted for it. */
  reason: ShellUnavailableReasonSchema.nullable(),
  source: z.enum(['env', 'etc_shells', 'path', 'system']),
  /** Arguments that start an interactive session. */
  args: z.array(z.string()),
});

export const ShellDetectResultDtoSchema = z.object({
  platform: z.enum(['linux', 'win32']),
  shells: z.array(DetectedShellDtoSchema),
});

// --- profiles -------------------------------------------------------------------------------------

export const TerminalProfileIdParamSchema = z.object({ profileId: z.string().min(1) });

export const TerminalProfileNameSchema = z.string().trim().min(1).max(100);

const TerminalExecutableSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((value) => !/[\0\r\n]/.test(value), 'The executable must not contain line breaks.');

const TerminalArgsSchema = z
  .array(
    z
      .string()
      .max(4096)
      .refine((value) => !value.includes('\0'), 'No NUL in arguments.'),
  )
  .max(100);

/**
 * Environment of a profile. It is exported with the configuration, so it must not hold secrets:
 * the service rejects names that look like credentials (TOKEN, PASSWORD, SECRET, KEY, ...).
 */
export const TerminalEnvSchema = z
  .record(
    z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Invalid environment variable name.')
      .max(200),
    z
      .string()
      .max(8192)
      .refine((value) => !value.includes('\0'), 'No NUL in values.'),
  )
  .refine((env) => Object.keys(env).length <= 200, 'At most 200 variables.');

const OptionalPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .refine((value) => !value.includes('\0'), 'No NUL in paths.');

const StartupCommandSchema = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .refine((value) => !/[\0\r\n]/.test(value), 'The startup command must be a single line.');

export const CreateTerminalProfileSchema = z.object({
  name: TerminalProfileNameSchema,
  executable: TerminalExecutableSchema,
  args: TerminalArgsSchema.optional(),
  env: TerminalEnvSchema.optional(),
  cwdDefault: OptionalPathSchema.nullable().optional(),
  startupCommand: StartupCommandSchema.nullable().optional(),
  projectId: z.string().min(1).nullable().optional(),
  isDefault: z.boolean().optional(),
});

export const UpdateTerminalProfileSchema = CreateTerminalProfileSchema.omit({
  isDefault: true,
})
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'At least one profile field must be provided.');

export const TerminalProfileDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  executable: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  cwdDefault: z.string().nullable(),
  startupCommand: z.string().nullable(),
  projectId: z.string().nullable(),
  isDefault: z.boolean(),
  /** Whether the executable can run now. Checked when the list is requested, never cached. */
  available: z.boolean(),
  unavailableReason: ShellUnavailableReasonSchema.nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

export const TerminalProfileListDtoSchema = z.object({
  profiles: z.array(TerminalProfileDtoSchema),
});

// --- sessions -------------------------------------------------------------------------------------

export const TerminalSessionIdParamSchema = z.object({ sessionId: z.string().min(1) });

export const TerminalSessionStateSchema = z.enum(['running', 'exited', 'closed', 'lost']);

export const TerminalColsSchema = z.number().int().min(TERMINAL_MIN_COLS).max(TERMINAL_MAX_COLS);
export const TerminalRowsSchema = z.number().int().min(TERMINAL_MIN_ROWS).max(TERMINAL_MAX_ROWS);
export const TerminalSessionNameSchema = z.string().trim().min(1).max(100);

export const OpenTerminalSchema = z.object({
  /** Default: the default profile, or the first available shell. */
  profileId: z.string().min(1).optional(),
  projectId: z.string().min(1),
  name: TerminalSessionNameSchema.optional(),
  /** Default: the profile's directory, otherwise the project directory. Must stay inside the project. */
  cwd: OptionalPathSchema.optional(),
  cols: TerminalColsSchema,
  rows: TerminalRowsSchema,
});

export const ResizeTerminalSchema = z.object({
  cols: TerminalColsSchema,
  rows: TerminalRowsSchema,
});

export const TerminalInputSchema = z.object({
  /** Text exactly as typed; control keys included (Ctrl+C is "\u0003"). */
  data: z.string().min(1).max(TERMINAL_MAX_INPUT_CHARS),
});

export const RenameTerminalSchema = z.object({ name: TerminalSessionNameSchema });

export const TerminalAttachQuerySchema = z.object({
  /** Last output sequence number the client already holds; omitted = everything retained. */
  afterSeq: z.coerce.number().int().nonnegative().optional(),
});

export const TerminalSessionDtoSchema = z.object({
  id: z.string(),
  profileId: z.string().nullable(),
  projectId: z.string().nullable(),
  name: z.string(),
  cwd: z.string(),
  state: TerminalSessionStateSchema,
  cols: z.number().int().nullable(),
  rows: z.number().int().nullable(),
  /** Newest output sequence number; 0 when the session printed nothing (or was lost). */
  lastSeq: z.number().int().nonnegative(),
  exitCode: z.number().int().nullable(),
  exitSignal: z.string().nullable(),
  /**
   * True only while the session is `running`. A `lost` session belonged to a backend that is gone:
   * its terminal could not be recovered and the UI must say so instead of reconnecting.
   */
  recoverable: z.boolean(),
  lostReason: z.enum(['backend_restarted']).nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  closedAt: z.number().int().nullable(),
});

export const TerminalSessionListDtoSchema = z.object({
  sessions: z.array(TerminalSessionDtoSchema),
});

export const TerminalSnapshotDtoSchema = z.object({
  /** Output to write into the client's terminal, in order. */
  data: z.string(),
  lastSeq: z.number().int().nonnegative(),
  /** Output was dropped by the scrollback limit (the client should say so). */
  truncated: z.boolean(),
  /** `afterSeq` did not belong to this session: clear the view, then write `data`. */
  reset: z.boolean(),
  droppedBytes: z.number().int().nonnegative(),
});

export const TerminalAttachDtoSchema = z.object({
  session: TerminalSessionDtoSchema,
  snapshot: TerminalSnapshotDtoSchema,
});

export const TerminalListQuerySchema = z.object({
  /** `true`/`1` also lists closed sessions kept as history. Default: no. */
  includeClosed: z
    .enum(['true', 'false', '1', '0'])
    .transform((value) => value === 'true' || value === '1')
    .optional(),
  projectId: z.string().min(1).optional(),
});

export const TerminalLogQuerySchema = z.object({
  /** `true`/`1` keeps the escape sequences (colours, cursor moves); default strips them. */
  raw: z
    .enum(['true', 'false', '1', '0'])
    .transform((value) => value === 'true' || value === '1')
    .optional(),
});

// --- error codes (`error.details.errorCode`) --------------------------------------------------------

export const TerminalErrorCodeSchema = z.enum([
  'TERMINAL_NOT_FOUND',
  'TERMINAL_PROFILE_NOT_FOUND',
  'TERMINAL_PROJECT_NOT_FOUND',
  'TERMINAL_PROFILE_NAME_CONFLICT',
  'TERMINAL_PROFILE_INVALID',
  'TERMINAL_PROFILE_SECRET_ENV',
  'TERMINAL_CWD_NOT_ALLOWED',
  'TERMINAL_CWD_INVALID',
  'TERMINAL_SHELL_UNAVAILABLE',
  'TERMINAL_NO_SHELL',
  'TERMINAL_SPAWN_FAILED',
  'TERMINAL_PTY_UNAVAILABLE',
  'TERMINAL_UNSUPPORTED_PLATFORM',
  'TERMINAL_LIMIT_REACHED',
  'TERMINAL_NOT_RUNNING',
  'TERMINAL_OUTPUT_UNAVAILABLE',
  'TERMINAL_INVALID_SIZE',
  'TERMINAL_INVALID_INPUT',
  'SHUTTING_DOWN',
]);

export type TerminalErrorCode = z.infer<typeof TerminalErrorCodeSchema>;

export const TERMINAL_ERROR_API_CODE: Record<TerminalErrorCode, ApiErrorCode> = {
  TERMINAL_NOT_FOUND: 'NOT_FOUND',
  TERMINAL_PROFILE_NOT_FOUND: 'NOT_FOUND',
  TERMINAL_PROJECT_NOT_FOUND: 'NOT_FOUND',
  TERMINAL_PROFILE_NAME_CONFLICT: 'CONFLICT',
  TERMINAL_PROFILE_INVALID: 'VALIDATION_FAILED',
  TERMINAL_PROFILE_SECRET_ENV: 'VALIDATION_FAILED',
  TERMINAL_CWD_NOT_ALLOWED: 'PATH_NOT_ALLOWED',
  TERMINAL_CWD_INVALID: 'PATH_NOT_ALLOWED',
  TERMINAL_SHELL_UNAVAILABLE: 'CONFLICT',
  TERMINAL_NO_SHELL: 'CONFLICT',
  TERMINAL_SPAWN_FAILED: 'CONFLICT',
  TERMINAL_PTY_UNAVAILABLE: 'INTERNAL_ERROR',
  TERMINAL_UNSUPPORTED_PLATFORM: 'INTERNAL_ERROR',
  TERMINAL_LIMIT_REACHED: 'CONFLICT',
  TERMINAL_NOT_RUNNING: 'CONFLICT',
  TERMINAL_OUTPUT_UNAVAILABLE: 'CONFLICT',
  TERMINAL_INVALID_SIZE: 'VALIDATION_FAILED',
  TERMINAL_INVALID_INPUT: 'VALIDATION_FAILED',
  SHUTTING_DOWN: 'INTERNAL_ERROR',
};

// --- realtime events (topic `terminal:{id}`) -------------------------------------------------------

export const TerminalOutputEventSchema = z.object({
  type: z.literal('output'),
  sessionId: z.string(),
  seq: z.number().int().positive(),
  data: z.string(),
});

export const TerminalStateEventSchema = z.object({
  type: z.literal('state'),
  sessionId: z.string(),
  session: TerminalSessionDtoSchema,
});

export const TerminalExitEventSchema = z.object({
  type: z.literal('exit'),
  sessionId: z.string(),
  exitCode: z.number().int().nullable(),
  signal: z.string().nullable(),
});

export const TerminalEventSchema = z.discriminatedUnion('type', [
  TerminalOutputEventSchema,
  TerminalStateEventSchema,
  TerminalExitEventSchema,
]);

/** Realtime: list-level hints (a session opened, renamed, finished, closed) on topic `terminals`. */
export const TERMINALS_TOPIC = 'terminals';
export const TERMINALS_CHANGED_EVENT = 'terminals.changed';
export const terminalTopic = (sessionId: string): string => `terminal:${sessionId}`;
/** `terminal:<id>` topics carry these envelope types (data shapes below). */
export const TERMINAL_OUTPUT_EVENT = 'terminal.output';
export const TERMINAL_STATE_EVENT = 'terminal.state';
export const TERMINAL_EXIT_EVENT = 'terminal.exit';
export const TERMINAL_SNAPSHOT_EVENT = 'terminal.snapshot';

export const TerminalsChangedEventDataSchema = z.object({
  id: z.string(),
  projectId: z.string().nullable(),
  state: TerminalSessionStateSchema,
});

/** Envelope `data` of `terminal.output`: `seq` is the session's own output sequence number. */
export const TerminalOutputEventDataSchema = TerminalOutputEventSchema.omit({ type: true });
export const TerminalStateEventDataSchema = TerminalStateEventSchema.omit({ type: true });
export const TerminalExitEventDataSchema = TerminalExitEventSchema.omit({ type: true });
/** Envelope `data` of `terminal.snapshot`: sent first after `subscribe` / `resume`. */
export const TerminalSnapshotEventDataSchema = TerminalAttachDtoSchema;

/** Reasons a terminal message over the WebSocket was refused (frame `{type:'error', topic, code}`). */
export const TerminalSocketErrorCodeSchema = z.enum([
  'NOT_SUBSCRIBED',
  'SESSION_NOT_FOUND',
  'SESSION_NOT_RUNNING',
  'RATE_LIMITED',
  'INVALID_INPUT',
  'INVALID_SIZE',
  'TOO_MANY_TERMINALS',
  'TERMINAL_ERROR',
]);

// --- types ----------------------------------------------------------------------------------------

export type DetectedShellDto = z.infer<typeof DetectedShellDtoSchema>;
export type ShellDetectResultDto = z.infer<typeof ShellDetectResultDtoSchema>;
export type CreateTerminalProfileRequest = z.infer<typeof CreateTerminalProfileSchema>;
export type UpdateTerminalProfileRequest = z.infer<typeof UpdateTerminalProfileSchema>;
export type TerminalProfileDto = z.infer<typeof TerminalProfileDtoSchema>;
export type TerminalProfileListDto = z.infer<typeof TerminalProfileListDtoSchema>;
export type TerminalSessionStateDto = z.infer<typeof TerminalSessionStateSchema>;
export type OpenTerminalRequest = z.infer<typeof OpenTerminalSchema>;
export type ResizeTerminalRequest = z.infer<typeof ResizeTerminalSchema>;
export type TerminalInputRequest = z.infer<typeof TerminalInputSchema>;
export type RenameTerminalRequest = z.infer<typeof RenameTerminalSchema>;
export type TerminalSessionDto = z.infer<typeof TerminalSessionDtoSchema>;
export type TerminalSessionListDto = z.infer<typeof TerminalSessionListDtoSchema>;
export type TerminalSnapshotDto = z.infer<typeof TerminalSnapshotDtoSchema>;
export type TerminalAttachDto = z.infer<typeof TerminalAttachDtoSchema>;
export type TerminalOutputEventDto = z.infer<typeof TerminalOutputEventSchema>;
export type TerminalStateEventDto = z.infer<typeof TerminalStateEventSchema>;
export type TerminalExitEventDto = z.infer<typeof TerminalExitEventSchema>;
export type TerminalEventDto = z.infer<typeof TerminalEventSchema>;
export type TerminalsChangedEventData = z.infer<typeof TerminalsChangedEventDataSchema>;
export type TerminalOutputEventData = z.infer<typeof TerminalOutputEventDataSchema>;
export type TerminalStateEventData = z.infer<typeof TerminalStateEventDataSchema>;
export type TerminalExitEventData = z.infer<typeof TerminalExitEventDataSchema>;
export type TerminalSnapshotEventData = z.infer<typeof TerminalSnapshotEventDataSchema>;
export type TerminalSocketErrorCode = z.infer<typeof TerminalSocketErrorCodeSchema>;
