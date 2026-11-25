import { z } from 'zod';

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
]);

export type RealtimeEnvelope = z.infer<typeof RealtimeEnvelopeSchema>;
export type RealtimeClientMessage = z.infer<typeof RealtimeClientMessageSchema>;
