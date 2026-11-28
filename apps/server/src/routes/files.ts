import {
  FileBackupListQuerySchema,
  FileBrowseQuerySchema,
  FileOpenInEditorRequestSchema,
  FileOutsideAccessRequestSchema,
  FileReadQuerySchema,
  FileRelativePathSchema,
  FileRestoreBackupRequestSchema,
  FileSearchModeSchema,
  FileWriteRequestSchema,
} from '@dwp/contracts';
import { OutsideAccessError } from '@dwp/modules';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendFileOperationError } from '../http/file-errors';
import { parseRequest } from '../http/validation';

/** The request body is JSON text of at most 2 MiB of content, which escaping can double or more. */
const FILE_WRITE_BODY_LIMIT = 8 * 1024 * 1024;

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });

const queryFlag = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/** Query form of `FileSearchRequestSchema` (query strings carry text only). */
const FileSearchQuerySchema = z.object({
  query: z.string().min(1).max(200),
  mode: FileSearchModeSchema.default('name'),
  path: FileRelativePathSchema.default(''),
  includeIgnored: queryFlag.default(false),
  caseSensitive: queryFlag.default(false),
  maxResults: z.coerce.number().int().min(1).max(500).default(100),
});

const OutsideAccessBodySchema = FileOutsideAccessRequestSchema.extend({
  /** The user's explicit decision to open this one file outside the project. */
  confirm: z.boolean().optional(),
});

/**
 * Project-scoped file access. Every path is relative to the project's root and checked by the
 * file guard (no `..`, no absolute paths, no symlink escapes, no writes into `.git`); file
 * content is returned to the caller but never logged.
 */
export function registerFileRoutes(server: FastifyInstance): void {
  const { files } = server.projectsRuntime;

  /** Parses `:projectId`, runs `work` and maps file/editor/project errors to API errors. */
  async function handle(
    request: FastifyRequest,
    reply: FastifyReply,
    work: (projectId: string) => Promise<unknown>,
    successCode = 200,
  ): Promise<FastifyReply> {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      const data = await work(params.projectId);
      return reply.code(successCode).send({ data });
    } catch (error) {
      if (sendFileOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  server.get('/api/v1/editors', async (request, reply) => {
    try {
      return reply.send({ data: await files.listEditors() });
    } catch (error) {
      if (sendFileOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  // --- reads (fixed sub-paths are separate routes; none takes a path in the URL) --------------

  server.get('/api/v1/projects/:projectId/files', (request, reply) => {
    const query = parseRequest(FileBrowseQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) => files.browse(projectId, query.path));
  });

  server.get('/api/v1/projects/:projectId/files/content', (request, reply) => {
    const query = parseRequest(FileReadQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) => files.read(projectId, query.path));
  });

  server.get('/api/v1/projects/:projectId/files/search', (request, reply) => {
    const query = parseRequest(FileSearchQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) => files.search(projectId, query));
  });

  server.get('/api/v1/projects/:projectId/files/backups', (request, reply) => {
    const query = parseRequest(FileBackupListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) => files.listBackups(projectId, query.path));
  });

  // --- writes ---------------------------------------------------------------------------------

  server.put(
    '/api/v1/projects/:projectId/files/content',
    { bodyLimit: FILE_WRITE_BODY_LIMIT },
    (request, reply) => {
      const body = parseRequest(FileWriteRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return handle(request, reply, (projectId) =>
        files.write(projectId, body.path, body.content, body.etag),
      );
    },
  );

  server.post('/api/v1/projects/:projectId/files/backups/restore', (request, reply) => {
    const body = parseRequest(FileRestoreBackupRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      files.restoreBackup(projectId, body.path, body.backupId, body.etag),
    );
  });

  // --- editors --------------------------------------------------------------------------------

  server.post('/api/v1/projects/:projectId/files/outside-access', (request, reply) => {
    const body = parseRequest(OutsideAccessBodySchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) => {
      // Opening something outside the project is a decision the caller has to state explicitly.
      if (body.confirm !== true) throw new OutsideAccessError('missing');
      return files.grantOutsideAccess(projectId, body.path);
    });
  });

  server.post('/api/v1/projects/:projectId/files/open-in-editor', (request, reply) => {
    const body = parseRequest(FileOpenInEditorRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) => files.openInEditor(projectId, body));
  });
}
