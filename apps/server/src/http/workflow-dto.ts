import type {
  WorkflowDefinitionDto,
  WorkflowDto,
  WorkflowNodeOutputDto,
  WorkflowNodeRunDto,
  WorkflowRunDetailDto,
  WorkflowRunDto,
} from '@dwp/contracts';
import type { NodeOutputView, WorkflowRunDetail } from '@dwp/modules';
import type { WorkflowNodeRunRecord, WorkflowRecord, WorkflowRunRecord } from '@dwp/storage';

/** Definitions are validated by the core validator before they are stored. */
const definitionOf = (value: unknown): WorkflowDefinitionDto => value as WorkflowDefinitionDto;

export function toWorkflowDto(record: WorkflowRecord): WorkflowDto {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    projectId: record.projectId,
    isTemplate: record.isTemplate,
    definition: definitionOf(record.definition),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function toWorkflowRunDto(record: WorkflowRunRecord): WorkflowRunDto {
  return {
    id: record.id,
    workflowId: record.workflowId,
    workflowName: record.workflowName,
    projectId: record.projectId,
    trigger: record.trigger,
    state: record.state,
    error: record.error,
    queuedAt: record.queuedAt,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
  };
}

export function toNodeRunDto(record: WorkflowNodeRunRecord): WorkflowNodeRunDto {
  return {
    runId: record.runId,
    nodeId: record.nodeId,
    state: record.state,
    attempts: record.attempts,
    exitCode: record.exitCode,
    executionId: record.executionId,
    output: record.output,
    error: record.error,
    reason: record.reason,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
  };
}

export function toRunDetailDto(detail: WorkflowRunDetail): WorkflowRunDetailDto {
  return {
    ...toWorkflowRunDto(detail.run),
    definition: definitionOf(detail.run.definition),
    nodes: detail.nodes.map(toNodeRunDto),
  };
}

export function toNodeOutputDto(view: NodeOutputView): WorkflowNodeOutputDto {
  return {
    runId: view.runId,
    nodeId: view.nodeId,
    executionId: view.executionId,
    state: view.state,
    exitCode: view.exitCode,
    output: view.output,
  };
}
