import {
  GitBlameQuerySchema,
  GitCherryPickRequestSchema,
  GitCommitDetailQuerySchema,
  GitCompareQuerySchema,
  GitGraphQuerySchema,
  GitMergeRequestSchema,
  GitRebaseInteractiveRequestSchema,
  GitRebaseStartRequestSchema,
  GitReflogQuerySchema,
  GitResetModeRequestSchema,
  GitResolveRequestSchema,
  GitRevertRequestSchema,
  GitStashBranchRequestSchema,
  GitStashDropRequestSchema,
  GitStashIndexRequestSchema,
  GitStashPushRequestSchema,
} from '@dwp/contracts';
import type { GitTarget } from '@dwp/modules';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendGitOperationError } from '../http/git-errors';
import { sendRepoOperationError } from '../http/repo-errors';
import { parseRequest } from '../http/validation';

const IdSchema = z.string().min(1).max(200);
const ShaParamsSchema = z.object({ id: IdSchema, sha: z.string().min(1).max(255) });
const IndexParamsSchema = z.object({
  id: IdSchema,
  index: z.coerce.number().int().min(0).max(10_000),
});
const IdParamsSchema = z.object({ id: IdSchema });
const StashPathQuerySchema = GitCommitDetailQuerySchema;

/** Strips `undefined` so `exactOptionalPropertyTypes` accepts the object. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as never;
}

/**
 * Advanced Git (graph, commit detail, compare, reflog, stash, merge, cherry-pick, revert, rebase,
 * continue/skip/abort, conflicts). Every route exists twice with the same handler:
 * `/repos/:id/git/*` (target `{repoId}`) and `/projects/:id/git/*` (target `{projectId}`).
 * Contract: `docs/21-git-advanced-contract.md`.
 */
export function registerGitAdvancedRoutes(server: FastifyInstance): void {
  const { git } = server.projectsRuntime;

  for (const scope of ['repos', 'projects'] as const) {
    const base = `/api/v1/${scope}/:id/git`;

    /** Runs `work` for the target named by `:id`, mapping Git errors to API errors. */
    async function on(
      request: FastifyRequest,
      reply: FastifyReply,
      work: (target: GitTarget) => Promise<unknown>,
      successCode = 200,
    ): Promise<FastifyReply> {
      const params = parseRequest(IdParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const target: GitTarget =
        scope === 'repos' ? { repoId: params.id } : { projectId: params.id };
      try {
        const data = await work(target);
        return reply.code(successCode).send({ data });
      } catch (error) {
        const sent =
          scope === 'repos'
            ? sendRepoOperationError(reply, request, error)
            : sendGitOperationError(reply, request, error);
        if (sent) return reply;
        throw error;
      }
    }

    // --- reads ------------------------------------------------------------------------------

    server.get(`${base}/state`, (request, reply) =>
      on(request, reply, (target) => git.repoState(target)),
    );

    server.get(`${base}/graph`, (request, reply) => {
      const query = parseRequest(GitGraphQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.graph(target, defined(query)));
    });

    server.get(`${base}/commits/:sha`, (request, reply) => {
      const params = parseRequest(ShaParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const query = parseRequest(GitCommitDetailQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.commitDetail(target, params.sha, defined(query)));
    });

    server.get(`${base}/compare`, (request, reply) => {
      const query = parseRequest(GitCompareQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.compare(target, defined(query)));
    });

    server.get(`${base}/reflog`, (request, reply) => {
      const query = parseRequest(GitReflogQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.reflog(target, defined(query)));
    });

    server.get(`${base}/stash`, (request, reply) =>
      on(request, reply, (target) => git.stashList(target)),
    );

    server.get(`${base}/stash/:index`, (request, reply) => {
      const params = parseRequest(IndexParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const query = parseRequest(StashPathQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.stashShow(target, params.index, defined(query)));
    });

    server.get(`${base}/conflicts`, (request, reply) =>
      on(request, reply, (target) => git.conflicts(target)),
    );

    server.get(`${base}/blame`, (request, reply) => {
      const query = parseRequest(GitBlameQuerySchema, request.query, reply, request);
      if (!query) return reply;
      return on(request, reply, (target) => git.blame(target, defined(query)));
    });

    // --- merge, cherry-pick, revert -----------------------------------------------------------

    server.post(`${base}/merge`, (request, reply) => {
      const body = parseRequest(GitMergeRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.merge(target, defined(body)));
    });

    server.post(`${base}/cherry-pick`, (request, reply) => {
      const body = parseRequest(GitCherryPickRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.cherryPick(target, defined(body)));
    });

    server.post(`${base}/revert`, (request, reply) => {
      const body = parseRequest(GitRevertRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.revert(target, defined(body)));
    });

    // --- rebase -------------------------------------------------------------------------------

    server.post(`${base}/rebase`, (request, reply) => {
      const body = parseRequest(GitRebaseStartRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.rebase(target, defined(body)));
    });

    server.post(`${base}/rebase/interactive`, (request, reply) => {
      const body = parseRequest(GitRebaseInteractiveRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.rebaseInteractive(target, defined(body)));
    });

    // --- continue / skip / abort --------------------------------------------------------------

    server.post(`${base}/continue`, (request, reply) =>
      on(request, reply, (target) => git.continueOperation(target)),
    );
    server.post(`${base}/skip`, (request, reply) =>
      on(request, reply, (target) => git.skipOperation(target)),
    );
    server.post(`${base}/abort`, (request, reply) =>
      on(request, reply, (target) => git.abortOperation(target)),
    );

    // --- stash --------------------------------------------------------------------------------

    server.post(`${base}/stash`, (request, reply) => {
      const body = parseRequest(GitStashPushRequestSchema, request.body ?? {}, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.stash(target, defined(body)));
    });

    server.post(`${base}/stash/apply`, (request, reply) => {
      const body = parseRequest(GitStashIndexRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.stashApply(target, body));
    });

    server.post(`${base}/stash/pop`, (request, reply) => {
      const body = parseRequest(GitStashIndexRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.stashPop(target, body));
    });

    server.post(`${base}/stash/drop`, (request, reply) => {
      const body = parseRequest(GitStashDropRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.stashDrop(target, defined(body)));
    });

    server.post(`${base}/stash/branch`, (request, reply) => {
      const body = parseRequest(GitStashBranchRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.stashBranch(target, body), 201);
    });

    // --- reset, resolve -----------------------------------------------------------------------

    server.post(`${base}/reset`, (request, reply) => {
      const body = parseRequest(GitResetModeRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.reset(target, defined(body)));
    });

    server.post(`${base}/resolve`, (request, reply) => {
      const body = parseRequest(GitResolveRequestSchema, request.body, reply, request);
      if (!body) return reply;
      return on(request, reply, (target) => git.resolveConflict(target, defined(body)));
    });
  }
}
