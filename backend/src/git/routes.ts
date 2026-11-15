import type { FastifyInstance, FastifyReply } from "fastify";
import { NotFoundError as ProjectNotFoundError } from "../projects/repository.js";
import { GitUnavailableError } from "./runner.js";
import { GitArgumentError } from "./validate.js";
import {
  ConfirmationRequiredError,
  GitNotFoundError,
  OperationInProgressError,
  type GitService,
} from "./service.js";

type Body = Record<string, unknown> | undefined;
type Params = { id: string };

/** contracts/git-api.md. Every repository endpoint is per project. */
export function registerGitRoutes(app: FastifyInstance, git: GitService): void {
  const base = "/api/projects/:id/git";

  /** One place that turns the service's refusals into the contract's responses. */
  async function respond(reply: FastifyReply, work: () => Promise<unknown>, successCode = 200) {
    try {
      const result = await work();
      return reply.code(successCode).send(result);
    } catch (error) {
      if (error instanceof GitUnavailableError) {
        return reply.code(200).send({ available: false, reason: error.reason, message: error.message });
      }
      if (error instanceof GitArgumentError) return reply.code(400).send({ code: "invalid-argument", error: error.message });
      if (error instanceof ConfirmationRequiredError) {
        return reply.code(428).send({ code: "confirmation-required", error: error.message, willLose: error.willLose });
      }
      if (error instanceof OperationInProgressError) {
        return reply.code(409).send({
          code: "operation-in-progress",
          error: error.message,
          operationId: error.operation.id,
          kind: error.operation.kind,
        });
      }
      if (error instanceof GitNotFoundError || error instanceof ProjectNotFoundError) {
        return reply.code(404).send({ error: error.message });
      }
      throw error;
    }
  }

  const project = (params: Params) => Number(params.id);
  const flag = (value: unknown) => value === true || value === "true";

  // ---------------------------------------------------------------- reading
  app.get<{ Params: Params }>(base, (req, reply) =>
    respond(reply, async () => ({ available: true, status: await git.status(project(req.params)) })),
  );
  app.get<{ Params: Params; Querystring: { skip?: string; limit?: string; ref?: string } }>(`${base}/log`, (req, reply) =>
    respond(reply, () =>
      git.log(project(req.params), Number(req.query.skip) || 0, Number(req.query.limit) || 100, req.query.ref || undefined),
    ),
  );
  app.get<{ Params: Params & { sha: string } }>(`${base}/commits/:sha`, (req, reply) =>
    respond(reply, () => git.commit(project(req.params), req.params.sha)),
  );
  app.get<{ Params: Params; Querystring: { scope?: string; path?: string } }>(`${base}/diff`, (req, reply) =>
    respond(reply, () => git.diff(project(req.params), req.query.scope === "staged" ? "staged" : "worktree", req.query.path)),
  );
  app.get<{ Params: Params & { sha: string }; Querystring: { path?: string } }>(`${base}/commits/:sha/diff`, (req, reply) =>
    respond(reply, () => git.commitDiff(project(req.params), req.params.sha, req.query.path)),
  );
  app.get<{ Params: Params }>(`${base}/branches`, (req, reply) => respond(reply, () => git.branches(project(req.params))));
  app.get<{ Params: Params }>(`${base}/stashes`, (req, reply) => respond(reply, () => git.stashes(project(req.params))));
  app.get<{ Params: Params }>(`${base}/remotes`, (req, reply) => respond(reply, () => git.remotes(project(req.params))));
  app.get<{ Params: Params }>(`${base}/operations`, (req, reply) => respond(reply, () => git.operations(project(req.params))));

  // ----------------------------------------------------- everyday operations
  app.post<{ Params: Params; Body: Body }>(`${base}/stage`, (req, reply) =>
    respond(reply, () => git.stage(project(req.params), req.body?.paths)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/unstage`, (req, reply) =>
    respond(reply, () => git.unstage(project(req.params), req.body?.paths)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/discard`, (req, reply) =>
    respond(reply, () => git.discard(project(req.params), req.body?.paths, flag(req.body?.confirm))),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/commit`, (req, reply) =>
    respond(reply, () => git.commitChanges(project(req.params), req.body?.message)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/branches`, (req, reply) =>
    respond(reply, () =>
      git.createBranch(project(req.params), req.body?.name, req.body?.startPoint, flag(req.body?.checkout)),
    ),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/checkout`, (req, reply) =>
    respond(reply, () => git.checkout(project(req.params), { branch: req.body?.branch, commit: req.body?.commit })),
  );
  app.delete<{ Params: Params & { name: string }; Querystring: { force?: string; confirm?: string } }>(
    `${base}/branches/:name`,
    (req, reply) =>
      respond(reply, () =>
        git.deleteBranch(project(req.params), req.params.name, flag(req.query.force), flag(req.query.confirm)),
      ),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/stashes`, (req, reply) =>
    respond(reply, () => git.stashPush(project(req.params), req.body?.message, flag(req.body?.includeUntracked))),
  );
  app.post<{ Params: Params & { index: string }; Body: Body }>(`${base}/stashes/:index/apply`, (req, reply) =>
    respond(reply, () => git.stashApply(project(req.params), Number(req.params.index), flag(req.body?.pop))),
  );
  app.delete<{ Params: Params & { index: string }; Querystring: { confirm?: string } }>(
    `${base}/stashes/:index`,
    (req, reply) => respond(reply, () => git.stashDrop(project(req.params), Number(req.params.index), flag(req.query.confirm))),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/remotes`, (req, reply) =>
    respond(reply, () => git.addRemote(project(req.params), req.body?.name, req.body?.url)),
  );
  app.put<{ Params: Params & { name: string }; Body: Body }>(`${base}/remotes/:name`, (req, reply) =>
    respond(reply, () => git.updateRemote(project(req.params), req.params.name, { newName: req.body?.newName, url: req.body?.url })),
  );
  app.delete<{ Params: Params & { name: string }; Querystring: { confirm?: string } }>(
    `${base}/remotes/:name`,
    (req, reply) => respond(reply, () => git.removeRemote(project(req.params), req.params.name, flag(req.query.confirm))),
  );

  // ------------------------------------------- long operations (202 + events)
  app.post<{ Params: Params; Body: Body }>(`${base}/fetch`, (req, reply) =>
    respond(reply, async () => ({ operationId: await git.fetch(project(req.params), req.body?.remote) }), 202),
  );
  app.post<{ Params: Params }>(`${base}/pull`, (req, reply) =>
    respond(reply, async () => ({ operationId: await git.pull(project(req.params)) }), 202),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/push`, (req, reply) =>
    respond(
      reply,
      async () => ({
        operationId: await git.push(project(req.params), {
          setUpstream: flag(req.body?.setUpstream),
          force: req.body?.force as boolean | { expectedRemoteSha?: unknown } | undefined,
          confirm: flag(req.body?.confirm),
        }),
      }),
      202,
    ),
  );
  app.post<{ Body: Body }>("/api/git/clone", (req, reply) =>
    respond(
      reply,
      async () => ({
        operationId: await git.clone({
          url: req.body?.url,
          parentDirectory: req.body?.parentDirectory,
          folderName: req.body?.folderName,
        }),
      }),
      202,
    ),
  );
  app.post<{ Params: { operationId: string } }>("/api/git/operations/:operationId/cancel", async (req) => ({
    cancelled: git.cancel(req.params.operationId),
  }));

  // ------------------------------------------------------ history operations
  app.post<{ Params: Params; Body: Body }>(`${base}/merge`, (req, reply) =>
    respond(reply, () => git.merge(project(req.params), req.body?.branch)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/rebase`, (req, reply) =>
    respond(reply, () => git.rebase(project(req.params), req.body?.onto)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/cherry-pick`, (req, reply) =>
    respond(reply, () => git.cherryPick(project(req.params), req.body?.sha)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/revert`, (req, reply) =>
    respond(reply, () => git.revert(project(req.params), req.body?.sha)),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/reset`, (req, reply) =>
    respond(reply, () => git.reset(project(req.params), req.body?.mode, req.body?.target, flag(req.body?.confirm))),
  );
  app.post<{ Params: Params }>(`${base}/operation/continue`, (req, reply) =>
    respond(reply, () => git.continueOperation(project(req.params))),
  );
  app.post<{ Params: Params }>(`${base}/operation/abort`, (req, reply) =>
    respond(reply, () => git.abortOperation(project(req.params))),
  );
  app.post<{ Params: Params; Body: Body }>(`${base}/mark-resolved`, (req, reply) =>
    respond(reply, () => git.markResolved(project(req.params), req.body?.paths, flag(req.body?.confirm))),
  );
}
