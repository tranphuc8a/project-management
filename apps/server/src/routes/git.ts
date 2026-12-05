import {
  GitCheckoutRequestSchema,
  GitCommitRequestSchema,
  GitConfirmationSchema,
  GitCreateBranchRequestSchema,
  GitDiffQuerySchema,
  GitFetchRequestSchema,
  GitHistoryQuerySchema,
  GitOperationRequestSchema,
  GitPathsRequestSchema,
  GitPullRequestSchema,
  GitPushRequestSchema,
} from '@dwp/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendGitOperationError } from '../http/git-errors';
import { parseRequest } from '../http/validation';

const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });
const ExecuteConfirmationSchema = z.object({ confirmation: GitConfirmationSchema.optional() });

/**
 * Git over a registered project. The repository is always the project's own folder: no route
 * takes a repository path. File paths in bodies are validated by the service (inside the
 * repository, outside `.git`, no escaping symlinks).
 */
export function registerGitRoutes(server: FastifyInstance): void {
  const { git } = server.projectsRuntime;

  /** Parses `:projectId`, runs `work` and maps project/Git errors to API errors. */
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
      if (sendGitOperationError(reply, request, error, { legacy: true })) return reply;
      throw error;
    }
  }

  // --- reads ----------------------------------------------------------------------------------

  server.get('/api/v1/projects/:projectId/git/status', (request, reply) =>
    handle(request, reply, (projectId) => git.status(projectId)),
  );

  server.get('/api/v1/projects/:projectId/git/history', (request, reply) => {
    const query = parseRequest(GitHistoryQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) => git.history(projectId, query));
  });

  server.get('/api/v1/projects/:projectId/git/diff', (request, reply) => {
    const query = parseRequest(GitDiffQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return handle(request, reply, (projectId) =>
      git.diff(projectId, {
        staged: query.staged,
        untracked: query.untracked,
        ...(query.path === undefined ? {} : { path: query.path }),
      }),
    );
  });

  server.get('/api/v1/projects/:projectId/git/branches', (request, reply) =>
    handle(request, reply, (projectId) => git.branches(projectId)),
  );

  server.get('/api/v1/projects/:projectId/git/remotes', (request, reply) =>
    handle(request, reply, (projectId) => git.remotes(projectId)),
  );

  // --- operations -----------------------------------------------------------------------------

  server.post('/api/v1/projects/:projectId/git/stage', (request, reply) => {
    const body = parseRequest(GitPathsRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) => git.stage(projectId, body.paths));
  });

  server.post('/api/v1/projects/:projectId/git/unstage', (request, reply) => {
    const body = parseRequest(GitPathsRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) => git.unstage(projectId, body.paths));
  });

  server.post('/api/v1/projects/:projectId/git/commit', (request, reply) => {
    const body = parseRequest(GitCommitRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      git.commit(projectId, {
        amend: body.amend,
        allowEmpty: body.allowEmpty,
        signoff: body.signoff,
        ...(body.message === undefined ? {} : { message: body.message }),
        ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
      }),
    );
  });

  server.post('/api/v1/projects/:projectId/git/branch', (request, reply) => {
    const body = parseRequest(GitCreateBranchRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(
      request,
      reply,
      (projectId) =>
        git.createBranch(projectId, {
          name: body.name,
          checkout: body.checkout,
          ...(body.from === undefined ? {} : { from: body.from }),
        }),
      201,
    );
  });

  server.post('/api/v1/projects/:projectId/git/checkout', (request, reply) => {
    const body = parseRequest(GitCheckoutRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      git.checkout(projectId, {
        ref: body.ref,
        force: body.force,
        ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
      }),
    );
  });

  server.post('/api/v1/projects/:projectId/git/fetch', (request, reply) => {
    const body = parseRequest(GitFetchRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      git.fetch(projectId, {
        prune: body.prune,
        ...(body.remote === undefined ? {} : { remote: body.remote }),
      }),
    );
  });

  server.post('/api/v1/projects/:projectId/git/pull', (request, reply) => {
    const body = parseRequest(GitPullRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      git.pull(projectId, body.remote === undefined ? {} : { remote: body.remote }),
    );
  });

  server.post('/api/v1/projects/:projectId/git/push', (request, reply) => {
    const body = parseRequest(GitPushRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) =>
      git.push(projectId, {
        setUpstream: body.setUpstream,
        ...(body.remote === undefined ? {} : { remote: body.remote }),
        ...(body.branch === undefined ? {} : { branch: body.branch }),
      }),
    );
  });

  // --- describe + confirm ---------------------------------------------------------------------

  server.post('/api/v1/projects/:projectId/git/operations/describe', (request, reply) => {
    const body = parseRequest(GitOperationRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return handle(request, reply, (projectId) => git.describeOperation(projectId, body));
  });

  server.post('/api/v1/projects/:projectId/git/operations/execute', (request, reply) => {
    const body = parseRequest(GitOperationRequestSchema, request.body, reply, request);
    if (!body) return reply;
    const confirmation = parseRequest(ExecuteConfirmationSchema, request.body, reply, request);
    if (!confirmation) return reply;
    return handle(request, reply, (projectId) =>
      git.executeOperation(projectId, body, confirmation.confirmation),
    );
  });
}
