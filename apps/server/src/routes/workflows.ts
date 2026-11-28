import {
  CreateWorkflowSchema,
  UpdateWorkflowSchema,
  WorkflowListQuerySchema,
  WorkflowRunListQuerySchema,
  WorkflowValidateRequestSchema,
  WORKFLOWS_CHANGED_EVENT,
  WORKFLOWS_TOPIC,
  type WorkflowValidationResultDto,
  type WorkflowsChangedEventData,
} from '@dwp/contracts';
import { WorkflowValidationError } from '@dwp/core';
import { WorkflowNotFoundError, WorkflowRunNotFoundError } from '@dwp/modules';
import type { CreateWorkflowRequest, UpdateWorkflowRequest } from '@dwp/modules';
import type { WorkflowListOptions, WorkflowRunListOptions } from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseRequest } from '../http/validation';
import {
  toNodeOutputDto,
  toRunDetailDto,
  toWorkflowDto,
  toWorkflowRunDto,
} from '../http/workflow-dto';
import { sendWorkflowNodeNotFound, sendWorkflowOperationError } from '../http/workflow-errors';

const IdParamsSchema = z.object({ id: z.string().min(1).max(200) });
const RunParamsSchema = z.object({ runId: z.string().min(1).max(200) });
const NodeParamsSchema = RunParamsSchema.extend({ nodeId: z.string().min(1).max(200) });

/** Drops `undefined` members so zod output satisfies `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

export function registerWorkflowRoutes(server: FastifyInstance): void {
  const { workflows } = server.projectsRuntime;

  const changed = (data: WorkflowsChangedEventData): void => {
    try {
      server.realtimeHub.publish(WORKFLOWS_TOPIC, WORKFLOWS_CHANGED_EVENT, data);
    } catch (error) {
      server.log.warn(
        { errorName: error instanceof Error ? error.name : 'UnknownError' },
        'Publishing a workflow change failed.',
      );
    }
  };

  async function guard<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => T | Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    try {
      return { ok: true, value: await work() };
    } catch (error) {
      if (sendWorkflowOperationError(reply, request, error)) return { ok: false };
      throw error;
    }
  }

  // --- definitions (fixed segments first) -----------------------------------------------------

  server.get('/api/v1/workflows', async (request, reply) => {
    const query = parseRequest(WorkflowListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return reply.send({
      data: workflows.list(defined(query) as WorkflowListOptions).map(toWorkflowDto),
    });
  });

  server.post('/api/v1/workflows', async (request, reply) => {
    const body = parseRequest(CreateWorkflowSchema, request.body, reply, request);
    if (!body) return reply;
    const result = await guard(request, reply, () =>
      workflows.create(defined(body) as CreateWorkflowRequest),
    );
    if (!result.ok) return reply;
    changed({ id: result.value.id });
    return reply.code(201).send({ data: toWorkflowDto(result.value) });
  });

  // Validation never saves anything and answers 200 with the problems it found.
  server.post('/api/v1/workflows/validate', async (request, reply) => {
    const body = parseRequest(WorkflowValidateRequestSchema, request.body, reply, request);
    if (!body) return reply;
    let result: WorkflowValidationResultDto = { valid: true, issues: [] };
    try {
      workflows.validate(body.definition);
    } catch (error) {
      if (!(error instanceof WorkflowValidationError)) throw error;
      result = {
        valid: false,
        issues: error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
      };
    }
    return reply.send({ data: result });
  });

  server.get('/api/v1/workflows/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const workflow = workflows.get(params.id);
    if (!workflow) {
      sendWorkflowOperationError(reply, request, new WorkflowNotFoundError(params.id));
      return reply;
    }
    return reply.send({ data: toWorkflowDto(workflow) });
  });

  server.patch('/api/v1/workflows/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateWorkflowSchema, request.body, reply, request);
    if (!body) return reply;
    const result = await guard(request, reply, () =>
      workflows.update(params.id, defined(body) as UpdateWorkflowRequest),
    );
    if (!result.ok) return reply;
    changed({ id: params.id });
    return reply.send({ data: toWorkflowDto(result.value) });
  });

  server.delete('/api/v1/workflows/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = await guard(request, reply, () => {
      if (!workflows.delete(params.id)) throw new WorkflowNotFoundError(params.id);
    });
    if (!result.ok) return reply;
    changed({ id: params.id });
    return reply.code(204).send();
  });

  // --- runs -----------------------------------------------------------------------------------

  server.post('/api/v1/workflows/:id/run', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = await guard(request, reply, () => workflows.run(params.id));
    if (!result.ok) return reply;
    return reply.code(202).send({ data: toWorkflowRunDto(result.value) });
  });

  server.get('/api/v1/workflow-runs', async (request, reply) => {
    const query = parseRequest(WorkflowRunListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    const options: WorkflowRunListOptions = {
      limit: query.limit + 1,
      offset: query.offset,
      ...(query.workflowId === undefined ? {} : { workflowId: query.workflowId }),
      ...(query.state === undefined ? {} : { state: query.state }),
    };
    const records = workflows.listRuns(options);
    return reply.send({
      data: records.slice(0, query.limit).map(toWorkflowRunDto),
      nextCursor: records.length > query.limit ? String(query.offset + query.limit) : null,
    });
  });

  server.get('/api/v1/workflow-runs/:runId', async (request, reply) => {
    const params = parseRequest(RunParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = await guard(request, reply, () => {
      const detail = workflows.getRun(params.runId);
      if (!detail) throw new WorkflowRunNotFoundError(params.runId);
      return detail;
    });
    if (!result.ok) return reply;
    return reply.send({ data: toRunDetailDto(result.value) });
  });

  // Resolves once every node has settled, so the answer already shows the stopped tree.
  server.post('/api/v1/workflow-runs/:runId/cancel', async (request, reply) => {
    const params = parseRequest(RunParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = await guard(request, reply, async () => {
      await workflows.cancelRun(params.runId);
      const detail = workflows.getRun(params.runId);
      if (!detail) throw new WorkflowRunNotFoundError(params.runId);
      return detail;
    });
    if (!result.ok) return reply;
    return reply.send({ data: toRunDetailDto(result.value) });
  });

  server.get('/api/v1/workflow-runs/:runId/nodes/:nodeId/output', async (request, reply) => {
    const params = parseRequest(NodeParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = await guard(request, reply, () => {
      const detail = workflows.getRun(params.runId);
      if (!detail) throw new WorkflowRunNotFoundError(params.runId);
      return detail;
    });
    if (!result.ok) return reply;
    if (!result.value.nodes.some((node) => node.nodeId === params.nodeId)) {
      sendWorkflowNodeNotFound(reply, request);
      return reply;
    }
    return reply.send({ data: toNodeOutputDto(workflows.nodeOutput(params.runId, params.nodeId)) });
  });
}
