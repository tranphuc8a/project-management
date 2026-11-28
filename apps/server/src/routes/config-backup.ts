import {
  BackupFileNameParamSchema,
  ConfigExportQuerySchema,
  ConfigSnapshotBodySchema,
  RestoreConfigRequestSchema,
} from '@dwp/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { basename } from 'node:path';
import { sendBackupOperationError } from '../http/backup-errors';
import { sendApiError } from '../http/errors';
import { parseRequest } from '../http/validation';

/** The service accepts snapshots up to 32 MiB of JSON; the wrapper adds a little. */
const SNAPSHOT_BODY_LIMIT = 34 * 1024 * 1024;

function noStore(reply: FastifyReply): FastifyReply {
  return reply.header('cache-control', 'no-store').header('pragma', 'no-cache');
}

/**
 * Configuration export, validation and restore. Secrets leave the portal only through an export
 * that opted in and confirmed; error responses never carry values from a snapshot.
 */
export function registerConfigBackupRoutes(server: FastifyInstance): void {
  const { backup } = server.projectsRuntime;

  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown> | unknown,
    successCode = 200,
  ): Promise<FastifyReply> {
    try {
      return reply.code(successCode).send({ data: await work() });
    } catch (error) {
      if (sendBackupOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  server.get('/api/v1/config/export', (request, reply) => {
    const query = parseRequest(ConfigExportQuerySchema, request.query, reply, request);
    if (!query) return reply;
    noStore(reply);
    return respond(request, reply, () =>
      backup.exportConfig({ includeSecrets: query.includeSecrets, confirm: query.confirm }),
    );
  });

  server.post('/api/v1/config/validate', { bodyLimit: SNAPSHOT_BODY_LIMIT }, (request, reply) => {
    const body = parseRequest(ConfigSnapshotBodySchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () => backup.validateSnapshot(body.snapshot));
  });

  server.post(
    '/api/v1/config/restore/preview',
    { bodyLimit: SNAPSHOT_BODY_LIMIT },
    (request, reply) => {
      const body = parseRequest(ConfigSnapshotBodySchema, request.body, reply, request);
      if (!body) return reply;
      return respond(request, reply, () => backup.previewRestore(body.snapshot));
    },
  );

  server.post('/api/v1/config/restore', { bodyLimit: SNAPSHOT_BODY_LIMIT }, (request, reply) => {
    const body = parseRequest(RestoreConfigRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () => {
      const result = backup.restore(body.snapshot, {
        confirm: body.token,
        ...(body.acknowledgeActiveRuns === undefined
          ? {}
          : { acknowledgeActiveRuns: body.acknowledgeActiveRuns }),
      });
      // The file name is enough to read the copy back; the data directory stays private.
      return { ...result, preRestoreBackup: basename(result.preRestoreBackup) };
    });
  });

  server.get('/api/v1/config/backups', (request, reply) =>
    respond(request, reply, () => ({ backups: backup.listBackups() })),
  );

  server.post('/api/v1/config/backups', (request, reply) =>
    respond(request, reply, () => backup.createBackup(), 201),
  );

  server.get('/api/v1/config/backups/:name', (request, reply) => {
    const params = parseRequest(BackupFileNameParamSchema, request.params, reply, request);
    if (!params) return reply;
    noStore(reply);
    return respond(request, reply, () => {
      const text = backup.readBackup(params.name);
      try {
        return JSON.parse(text) as unknown;
      } catch {
        // Unreadable content is reported without echoing any of it.
        throw new BackupFileUnreadable();
      }
    }).catch((error: unknown) => {
      if (error instanceof BackupFileUnreadable) {
        return sendApiError(reply, request, 422, 'VALIDATION_FAILED', error.message, {
          errorCode: 'SNAPSHOT_INVALID',
        });
      }
      throw error;
    });
  });
}

class BackupFileUnreadable extends Error {
  constructor() {
    super('The backup file is not valid JSON.');
    this.name = 'BackupFileUnreadable';
  }
}
