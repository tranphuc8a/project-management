import {
  CloneRepoSchema,
  GitAddRemoteRequestSchema,
  GitCheckoutRequestSchema,
  GitCommitRequestSchema,
  GitConfirmationSchema,
  GitCreateBranchRequestSchema,
  GitCreateTagRequestSchema,
  GitDeleteBranchRequestSchema,
  GitDeleteTagRequestSchema,
  GitDiffQuerySchema,
  GitFetchRepoRequestSchema,
  GitHistoryQuerySchema,
  GitOperationRequestSchema,
  GitPathsRequestSchema,
  GitPullRepoRequestSchema,
  GitPushRepoRequestSchema,
  GitPushTagRequestSchema,
  GitRemoteUrlRequestSchema,
  GitRemoveRemoteRequestSchema,
  GitRenameBranchRequestSchema,
  GitRenameRemoteRequestSchema,
  GitSetUpstreamRequestSchema,
  InitRepoAtPathSchema,
  InitRepoSchema,
  RegisterRepoSchema,
  RepoIdParamsSchema,
  RepoListQuerySchema,
  UpdateRepoSchema,
} from '@dwp/contracts';
import type { GitTarget } from '@dwp/modules';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { sendRepoOperationError } from '../http/repo-errors';
import { parseRequest } from '../http/validation';

const CloneJobParamsSchema = z.object({ jobId: z.string().min(1).max(200) });
const RepoRemoteParamsSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(255),
});
const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });
const ExecuteConfirmationSchema = z.object({ confirmation: GitConfirmationSchema.optional() });

/** Strips `undefined` so `exactOptionalPropertyTypes` accepts the object. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as never;
}

/**
 * Repositories registered with the portal, independent of projects: the registry
 * (`/repos`), `git init`, clone jobs, and the Git operations of one repository
 * (`/repos/:id/git/*`). Unlike `/projects/:id/git/*`, fetch/pull/push must name their remote (and
 * branch) and nothing is guessed. Contract: `docs/20-repos-git-contract.md`.
 */
export function registerRepoRoutes(server: FastifyInstance): void {
  const { repos, git } = server.projectsRuntime;

  /** Runs `work`, maps registry/clone/Git errors to API errors. */
  async function run(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown>,
    successCode = 200,
  ): Promise<FastifyReply> {
    try {
      const data = await work();
      return reply.code(successCode).send({ data });
    } catch (error) {
      if (sendRepoOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  /** Like `run` for `/repos/:id/...`: parses the id into a repository Git target. */
  function onRepo(
    request: FastifyRequest,
    reply: FastifyReply,
    work: (target: GitTarget, id: string) => Promise<unknown>,
    successCode = 200,
  ): Promise<FastifyReply> | FastifyReply {
    const params = parseRequest(RepoIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return run(request, reply, () => work({ repoId: params.id }, params.id), successCode);
  }

  /**
   * Validates a body whose `remote` / `branch` are mandatory. A missing one is reported as 422
   * `REMOTE_REQUIRED` / `BRANCH_REQUIRED`; any other schema problem stays a 400.
   */
  function parseStrictBody<TSchema extends z.ZodType>(
    schema: TSchema,
    request: FastifyRequest,
    reply: FastifyReply,
  ): z.infer<TSchema> | null {
    const body: unknown = request.body ?? {};
    const result = schema.safeParse(body);
    if (result.success) return result.data;
    const record =
      typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    for (const field of ['remote', 'branch'] as const) {
      const missing = result.error.issues.some(
        (issue) =>
          issue.path[0] === field && issue.path.length === 1 && record[field] === undefined,
      );
      if (missing) {
        sendApiError(
          reply,
          request,
          422,
          'VALIDATION_FAILED',
          field === 'remote'
            ? 'An explicit remote is required.'
            : 'An explicit branch is required.',
          {
            errorCode: field === 'remote' ? 'REMOTE_REQUIRED' : 'BRANCH_REQUIRED',
            issues: result.error.issues.map(({ code, path, message }) => ({ code, path, message })),
          },
        );
        return null;
      }
    }
    return parseRequest(schema, body, reply, request);
  }

  // --- registry --------------------------------------------------------------------------------

  server.get('/api/v1/repos', (request, reply) => {
    const query = parseRequest(RepoListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return repos.list(query).then(
      (page) => reply.send(page),
      (error: unknown) => {
        if (sendRepoOperationError(reply, request, error)) return reply;
        throw error;
      },
    );
  });

  server.post('/api/v1/repos', (request, reply) => {
    const body = parseRequest(RegisterRepoSchema, request.body, reply, request);
    if (!body) return reply;
    return run(request, reply, () => repos.register(defined(body)), 201);
  });

  // Registered before `/repos/:id` routes; static segments win over parameters anyway.
  server.post('/api/v1/repos/init', (request, reply) => {
    const body = parseRequest(InitRepoAtPathSchema, request.body, reply, request);
    if (!body) return reply;
    return run(request, reply, () => repos.initAtPath(defined(body)), 201);
  });

  server.post('/api/v1/repos/clone', (request, reply) => {
    const body = parseRequest(CloneRepoSchema, request.body, reply, request);
    if (!body) return reply;
    return run(request, reply, () => repos.startClone(body), 202);
  });

  server.get('/api/v1/repos/clone', (request, reply) =>
    run(request, reply, () => Promise.resolve(repos.listCloneJobs())),
  );

  server.get('/api/v1/repos/clone/:jobId', (request, reply) => {
    const params = parseRequest(CloneJobParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return run(request, reply, () => Promise.resolve(repos.getCloneJob(params.jobId)));
  });

  server.post('/api/v1/repos/clone/:jobId/cancel', (request, reply) => {
    const params = parseRequest(CloneJobParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return run(request, reply, () => repos.cancelClone(params.jobId));
  });

  server.get('/api/v1/repos/:id', (request, reply) =>
    onRepo(request, reply, (_target, id) => repos.get(id)),
  );

  server.patch('/api/v1/repos/:id', (request, reply) => {
    const body = parseRequest(UpdateRepoSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (_target, id) => repos.update(id, defined(body)));
  });

  /** Removes the registration only; the folder is never touched. */
  server.delete('/api/v1/repos/:id', async (request, reply) => {
    const params = parseRequest(RepoIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    try {
      repos.unregister(params.id);
      return reply.code(204).send();
    } catch (error) {
      if (sendRepoOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/repos/:id/refresh', (request, reply) =>
    onRepo(request, reply, (_target, id) => repos.refresh(id)),
  );

  server.post('/api/v1/repos/:id/init', (request, reply) => {
    const body = parseRequest(InitRepoSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (_target, id) => repos.init(id, defined(body)));
  });

  /** The repository of a project's folder (registered on first use): how a project finds its repoId. */
  server.get('/api/v1/projects/:projectId/repo', (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    return run(request, reply, () => repos.ensureForProject(params.projectId));
  });

  // --- Git: reads ------------------------------------------------------------------------------

  server.get('/api/v1/repos/:id/git/status', (request, reply) =>
    onRepo(request, reply, (target) => git.status(target)),
  );

  server.get('/api/v1/repos/:id/git/history', (request, reply) => {
    const query = parseRequest(GitHistoryQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return onRepo(request, reply, (target) => git.history(target, query));
  });

  server.get('/api/v1/repos/:id/git/diff', (request, reply) => {
    const query = parseRequest(GitDiffQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return onRepo(request, reply, (target) =>
      git.diff(target, {
        staged: query.staged,
        untracked: query.untracked,
        ...(query.path === undefined ? {} : { path: query.path }),
      }),
    );
  });

  server.get('/api/v1/repos/:id/git/branches', (request, reply) =>
    onRepo(request, reply, (target) => git.branches(target)),
  );

  server.get('/api/v1/repos/:id/git/remotes', (request, reply) =>
    onRepo(request, reply, (target) => git.remotes(target)),
  );

  server.get('/api/v1/repos/:id/git/tags', (request, reply) =>
    onRepo(request, reply, (target) => git.tags(target)),
  );

  // --- Git: working tree and commits -----------------------------------------------------------

  server.post('/api/v1/repos/:id/git/stage', (request, reply) => {
    const body = parseRequest(GitPathsRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.stage(target, body.paths));
  });

  server.post('/api/v1/repos/:id/git/unstage', (request, reply) => {
    const body = parseRequest(GitPathsRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.unstage(target, body.paths));
  });

  server.post('/api/v1/repos/:id/git/commit', (request, reply) => {
    const body = parseRequest(GitCommitRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) =>
      git.commit(target, {
        amend: body.amend,
        allowEmpty: body.allowEmpty,
        signoff: body.signoff,
        ...(body.message === undefined ? {} : { message: body.message }),
        ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
      }),
    );
  });

  server.post('/api/v1/repos/:id/git/checkout', (request, reply) => {
    const body = parseRequest(GitCheckoutRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) =>
      git.checkout(target, {
        ref: body.ref,
        force: body.force,
        ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
      }),
    );
  });

  // --- Git: branches ---------------------------------------------------------------------------

  server.post('/api/v1/repos/:id/git/branch', (request, reply) => {
    const body = parseRequest(GitCreateBranchRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(
      request,
      reply,
      (target) =>
        git.createBranch(target, {
          name: body.name,
          checkout: body.checkout,
          ...(body.from === undefined ? {} : { from: body.from }),
        }),
      201,
    );
  });

  server.post('/api/v1/repos/:id/git/branches/rename', (request, reply) => {
    const body = parseRequest(GitRenameBranchRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) =>
      git.renameBranch(target, { branch: body.from, newName: body.to }),
    );
  });

  server.post('/api/v1/repos/:id/git/branches/upstream', (request, reply) => {
    const body = parseRequest(GitSetUpstreamRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.setUpstream(target, defined(body)));
  });

  server.post('/api/v1/repos/:id/git/branches/delete', (request, reply) => {
    const body = parseRequest(GitDeleteBranchRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) =>
      git.deleteBranch(target, {
        branch: body.branch,
        force: body.force,
        ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
      }),
    );
  });

  // --- Git: remotes and network ----------------------------------------------------------------

  server.post('/api/v1/repos/:id/git/remotes', (request, reply) => {
    const body = parseRequest(GitAddRemoteRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.addRemote(target, defined(body)), 201);
  });

  server.post('/api/v1/repos/:id/git/remotes/:name/rename', (request, reply) => {
    const params = parseRequest(RepoRemoteParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(GitRenameRemoteRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return run(request, reply, () =>
      git.renameRemote({ repoId: params.id }, { name: params.name, newName: body.newName }),
    );
  });

  server.post('/api/v1/repos/:id/git/remotes/:name/url', (request, reply) => {
    const params = parseRequest(RepoRemoteParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(GitRemoteUrlRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return run(request, reply, () =>
      git.setRemoteUrl(
        { repoId: params.id },
        { name: params.name, url: body.url, push: body.push },
      ),
    );
  });

  server.post('/api/v1/repos/:id/git/remotes/:name/remove', (request, reply) => {
    const params = parseRequest(RepoRemoteParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(GitRemoveRemoteRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return run(request, reply, () =>
      git.removeRemote(
        { repoId: params.id },
        {
          name: params.name,
          ...(body.confirmation === undefined ? {} : { confirmation: body.confirmation }),
        },
      ),
    );
  });

  server.post('/api/v1/repos/:id/git/fetch', (request, reply) => {
    const body = parseStrictBody(GitFetchRepoRequestSchema, request, reply);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.fetch(target, defined(body)));
  });

  server.post('/api/v1/repos/:id/git/pull', (request, reply) => {
    const body = parseStrictBody(GitPullRepoRequestSchema, request, reply);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.pull(target, defined(body)));
  });

  server.post('/api/v1/repos/:id/git/push', (request, reply) => {
    const body = parseStrictBody(GitPushRepoRequestSchema, request, reply);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.push(target, defined(body)));
  });

  // --- Git: tags -------------------------------------------------------------------------------

  server.post('/api/v1/repos/:id/git/tags', (request, reply) => {
    const body = parseRequest(GitCreateTagRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.createTag(target, defined(body)), 201);
  });

  server.post('/api/v1/repos/:id/git/tags/delete', (request, reply) => {
    const body = parseRequest(GitDeleteTagRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.deleteTag(target, body));
  });

  server.post('/api/v1/repos/:id/git/tags/push', (request, reply) => {
    const body = parseRequest(GitPushTagRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.pushTag(target, body));
  });

  // --- Git: describe + confirm -----------------------------------------------------------------

  server.post('/api/v1/repos/:id/git/operations/describe', (request, reply) => {
    const body = parseRequest(GitOperationRequestSchema, request.body, reply, request);
    if (!body) return reply;
    return onRepo(request, reply, (target) => git.describeOperation(target, body));
  });

  server.post('/api/v1/repos/:id/git/operations/execute', (request, reply) => {
    const body = parseRequest(GitOperationRequestSchema, request.body, reply, request);
    if (!body) return reply;
    const confirmation = parseRequest(ExecuteConfirmationSchema, request.body, reply, request);
    if (!confirmation) return reply;
    return onRepo(request, reply, (target) =>
      git.executeOperation(target, body, confirmation.confirmation),
    );
  });
}
