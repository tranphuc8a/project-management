import { z } from 'zod';
import { EXECUTION_MAX_INPUT_CHARS } from './executions';
import { TerminalColsSchema, TerminalRowsSchema, TERMINAL_MAX_INPUT_CHARS } from './terminals';

/** Topic of one terminal session: the only topic that accepts `terminal_input` / `terminal_resize`. */
export const TerminalTopicSchema = z.string().regex(/^terminal:[a-zA-Z0-9._-]{1,200}$/);

/** Topic of one execution: `execution_input` / `execution_resize` are accepted only on it. */
export const ExecutionTopicSchema = z.string().regex(/^execution:[a-zA-Z0-9._-]{1,200}$/);

export const RealtimeEnvelopeSchema = z.object({
  v: z.literal(1),
  seq: z.number().int().positive(),
  ts: z.number().int().nonnegative(),
  topic: z.string().min(1),
  type: z.string().min(1),
  data: z.unknown(),
});

export const RealtimeClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('subscribe'),
    topic: z.string().min(1),
  }),
  z.object({
    type: z.literal('unsubscribe'),
    topic: z.string().min(1),
  }),
  z.object({
    type: z.literal('resume'),
    topic: z.string().min(1),
    afterSeq: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('ping'),
  }),
  /** Text typed into a terminal (control keys included). Needs a prior `subscribe` of the topic. */
  z.object({
    type: z.literal('terminal_input'),
    topic: TerminalTopicSchema,
    data: z.string().min(1).max(TERMINAL_MAX_INPUT_CHARS),
  }),
  z.object({
    type: z.literal('terminal_resize'),
    topic: TerminalTopicSchema,
    cols: TerminalColsSchema,
    rows: TerminalRowsSchema,
  }),
  /**
   * Keystrokes for a running `tty` execution. Needs a prior `subscribe` of the topic; refused with
   * an `error` frame (`NOT_INTERACTIVE`, `NOT_RUNNING`, ...) otherwise. Never logged by the server.
   */
  z.object({
    type: z.literal('execution_input'),
    topic: ExecutionTopicSchema,
    data: z.string().min(1).max(EXECUTION_MAX_INPUT_CHARS),
  }),
  z.object({
    type: z.literal('execution_resize'),
    topic: ExecutionTopicSchema,
    cols: TerminalColsSchema,
    rows: TerminalRowsSchema,
  }),
]);

export type RealtimeEnvelope = z.infer<typeof RealtimeEnvelopeSchema>;
export type RealtimeClientMessage = z.infer<typeof RealtimeClientMessageSchema>;
