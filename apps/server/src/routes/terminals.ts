import {
  CreateTerminalProfileSchema,
  OpenTerminalSchema,
  RenameTerminalSchema,
  ResizeTerminalSchema,
  TerminalAttachQuerySchema,
  TerminalListQuerySchema,
  TerminalLogQuerySchema,
  UpdateTerminalProfileSchema,
} from '@dwp/contracts';
import { TerminalProfileNotFoundError } from '@dwp/storage';
import type { CreateTerminalProfileInput, UpdateTerminalProfileInput } from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { sendTerminalOperationError } from '../http/terminal-errors';
import { parseRequest } from '../http/validation';

const IdParamsSchema = z.object({ id: z.string().min(1).max(200) });

/** Session bodies are tiny (a name, a path, a size). */
const SESSION_BODY_LIMIT = 16 * 1024;
/** A profile may carry up to 200 variables of 8 KiB each; anything larger is refused with 413. */
const PROFILE_BODY_LIMIT = 2 * 1024 * 1024;

const ANSI_SEQUENCES = new RegExp(
  [
    '\\u001b\\][^\\u0007\\u001b]*(?:\\u0007|\\u001b\\\\)', // OSC (titles, hyperlinks)
    '\\u001b[PX^_][^\\u001b]*\\u001b\\\\', // DCS / SOS / PM / APC
    '\\u001b\\[[0-?]*[ -/]*[@-~]', // CSI (colours, cursor movement)
    '\\u001b[()*+][0-9A-Za-z]', // charset selection
    '\\u001b[@-Z\\\\-_=>]', // two-character escapes
  ].join('|'),
  'g',
);

/**
 * Text of a scrollback as a person saw it: no escape sequences, and a carriage return that
 * rewinds the line (progress bars, readline redraws) keeps only what ended up on screen.
 */
function stripAnsi(text: string): string {
  return text
    .replace(ANSI_SEQUENCES, '')
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map(
      (line) =>
        line
          .split('\r')
          .filter((part) => part !== '')
          .pop() ?? '',
    )
    .join('\n');
}

/** Drops `undefined` members so zod output satisfies `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

/**
 * Terminals: shells, profiles and sessions (US3). Output and input travel over the WebSocket
 * (`terminal:<id>` topic, see `realtime/terminal-socket.ts`); these routes manage the
 * resources and serve the replay (`snapshot`) and the downloadable log.
 */
export function registerTerminalRoutes(server: FastifyInstance): void {
  const { terminals } = server.projectsRuntime;

  /** Runs `work`; a terminal-domain error becomes its API error, anything else propagates. */
  async function handle(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => unknown,
    successCode = 200,
  ): Promise<FastifyReply> {
    try {
      const data = await work();
      return reply.code(successCode).send({ data });
    } catch (error) {
      if (sendTerminalOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  // --- shells and profiles ----------------------------------------------------------------------

  server.get('/api/v1/terminals/shells', (request, reply) =>
    handle(request, reply, () => terminals.detectShells()),
  );

  server.get('/api/v1/terminal-profiles', (request, reply) =>
    handle(request, reply, async () => ({ profiles: await terminals.listProfiles() })),
  );

  server.post(
    '/api/v1/terminal-profiles',
    { bodyLimit: PROFILE_BODY_LIMIT },
    async (request, reply) => {
      const body = parseRequest(CreateTerminalProfileSchema, request.body, reply, request);
      if (!body) return reply;
      if (body.projectId && !server.projectsRuntime.repository.getProject(body.projectId)) {
        return sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.', {
          errorCode: 'TERMINAL_PROJECT_NOT_FOUND',
          projectId: body.projectId,
        });
      }
      return handle(
        request,
        reply,
        () => terminals.createProfile(defined(body) as CreateTerminalProfileInput),
        201,
      );
    },
  );

  server.patch(
    '/api/v1/terminal-profiles/:id',
    { bodyLimit: PROFILE_BODY_LIMIT },
    async (request, reply) => {
      const params = parseRequest(IdParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(UpdateTerminalProfileSchema, request.body, reply, request);
      if (!body) return reply;
      if (body.projectId && !server.projectsRuntime.repository.getProject(body.projectId)) {
        return sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.', {
          errorCode: 'TERMINAL_PROJECT_NOT_FOUND',
          projectId: body.projectId,
        });
      }
      return handle(request, reply, () =>
        terminals.updateProfile(params.id, defined(body) as UpdateTerminalProfileInput),
      );
    },
  );

  server.post('/api/v1/terminal-profiles/:id/default', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return handle(request, reply, () => terminals.setDefaultProfile(params.id));
  });

  server.delete('/api/v1/terminal-profiles/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      if (!terminals.deleteProfile(params.id)) throw new TerminalProfileNotFoundError(params.id);
      return reply.code(204).send();
    } catch (error) {
      if (sendTerminalOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  // --- sessions (fixed segments such as `/terminals/shells` are registered before `/:id`) -------

  server.get('/api/v1/terminals', async (request, reply) => {
    const query = parseRequest(TerminalListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, () => ({
      sessions: terminals.list({
        includeClosed: query.includeClosed ?? false,
        ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
      }),
    }));
  });

  server.post('/api/v1/terminals', { bodyLimit: SESSION_BODY_LIMIT }, async (request, reply) => {
    const body = parseRequest(OpenTerminalSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, () => terminals.open(defined(body)), 201);
  });

  server.get('/api/v1/terminals/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return handle(request, reply, () => terminals.get(params.id));
  });

  server.patch(
    '/api/v1/terminals/:id',
    { bodyLimit: SESSION_BODY_LIMIT },
    async (request, reply) => {
      const params = parseRequest(IdParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(RenameTerminalSchema, request.body, reply, request);
      if (!body) return reply;
      return handle(request, reply, () => terminals.rename(params.id, body.name));
    },
  );

  server.delete('/api/v1/terminals/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return handle(request, reply, () => terminals.closeSession(params.id));
  });

  server.post(
    '/api/v1/terminals/:id/resize',
    { bodyLimit: SESSION_BODY_LIMIT },
    async (request, reply) => {
      const params = parseRequest(IdParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(ResizeTerminalSchema, request.body, reply, request);
      if (!body) return reply;
      return handle(request, reply, () => terminals.resize(params.id, body.cols, body.rows));
    },
  );

  server.get('/api/v1/terminals/:id/snapshot', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(TerminalAttachQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, () => {
      const { session, snapshot } = terminals.attach(params.id, query.afterSeq);
      return { session, snapshot };
    });
  });

  server.get('/api/v1/terminals/:id/log', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(TerminalLogQuerySchema, request.query, reply, request);
    if (!query) return reply;
    try {
      const { session, snapshot } = terminals.attach(params.id);
      if (snapshot.reset) {
        // Lost with a previous backend, or finished and evicted: there is no output to download.
        return sendApiError(
          reply,
          request,
          409,
          'CONFLICT',
          'The output of this terminal is no longer available.',
          { errorCode: 'TERMINAL_OUTPUT_UNAVAILABLE', state: session.state },
        );
      }
      const text = query.raw === true ? snapshot.data : stripAnsi(snapshot.data);
      return reply
        .code(200)
        .header('content-type', 'text/plain; charset=utf-8')
        .header('content-disposition', `attachment; filename="terminal-${session.id}.log"`)
        .header('cache-control', 'no-store')
        .header('x-terminal-truncated', String(snapshot.truncated))
        .send(text);
    } catch (error) {
      if (sendTerminalOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
