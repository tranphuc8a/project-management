import type {
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkspaceDto,
  WorkspaceMemberStateDto,
  WorkspaceRunDto,
} from '@dwp/contracts';
import { translate } from '../i18n';

// Pure logic of the Tasks tab: the workspace start/stop runs and workflow runs that are in
// progress (plus the few that just finished), with a progress count and where to open them.

export type TaskProgress = { done: number; total: number; unit: 'member' | 'node' };

export type TaskItem = {
  /** Unique across kinds (`workspace:<runId>`, `workflow:<runId>`). */
  key: string;
  kind: 'workspace' | 'workflow';
  /** Workspace id or workflow id (what the name links to). */
  subjectId: string;
  runId: string;
  name: string;
  /** Workspace: `start` / `stop`. Workflow: always `run`. */
  operation: 'start' | 'stop' | 'run';
  /** Run status of the kind, untouched (workspace `in_progress`…, workflow `running`…). */
  status: string;
  active: boolean;
  startedAt: number;
  finishedAt: number | null;
  progress: TaskProgress | null;
};

/** Finished runs stay listed this long so a quick run does not vanish before it is noticed. */
export const RECENT_TASK_MS = 10 * 60_000;
export const RECENT_TASK_LIMIT = 3;
/** Workflow runs asked for in one request. */
export const WORKFLOW_RUNS_LIMIT = 20;

/** Members that are no longer waiting or in motion: they reached a final or steady state. */
const IN_MOTION: readonly WorkspaceMemberStateDto[] = [
  'pending',
  'queued',
  'retrying',
  'starting',
  'stopping',
];

export function workspaceProgress(run: Pick<WorkspaceRunDto, 'members'>): TaskProgress {
  const total = run.members.length;
  const done = run.members.filter((member) => !IN_MOTION.includes(member.state)).length;
  return { done, total, unit: 'member' };
}

const NODE_IN_MOTION = ['pending', 'running'];

export function workflowProgress(
  detail: Pick<WorkflowRunDetailDto, 'nodes' | 'definition'> | undefined,
): TaskProgress | null {
  if (!detail) return null;
  const total = detail.definition.nodes.length;
  const done = detail.nodes.filter((node) => !NODE_IN_MOTION.includes(node.state)).length;
  return { done: Math.min(done, total), total, unit: 'node' };
}

export function progressText(progress: TaskProgress): string {
  return translate(
    progress.unit === 'member' ? 'panel.tasks.progressMembers' : 'panel.tasks.progressNodes',
    { done: progress.done, total: progress.total },
  );
}

export function progressPercent(progress: TaskProgress): number {
  return progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
}

export function workspaceTasks(
  workspaces: readonly Pick<WorkspaceDto, 'id' | 'name'>[],
  runsByWorkspace: ReadonlyMap<string, readonly WorkspaceRunDto[] | undefined>,
): TaskItem[] {
  const items: TaskItem[] = [];
  for (const workspace of workspaces) {
    for (const run of runsByWorkspace.get(workspace.id) ?? []) {
      items.push({
        key: `workspace:${run.id}`,
        kind: 'workspace',
        subjectId: workspace.id,
        runId: run.id,
        name: workspace.name,
        operation: run.operation,
        status: run.status,
        active: run.status === 'in_progress',
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        progress: workspaceProgress(run),
      });
    }
  }
  return items;
}

export function workflowTasks(
  runs: readonly WorkflowRunDto[],
  details: ReadonlyMap<string, WorkflowRunDetailDto | undefined>,
): TaskItem[] {
  return runs.map((run) => ({
    key: `workflow:${run.id}`,
    kind: 'workflow',
    subjectId: run.workflowId,
    runId: run.id,
    name: run.workflowName,
    operation: 'run',
    status: run.state,
    active: run.state === 'queued' || run.state === 'running',
    startedAt: run.startedAt ?? run.queuedAt,
    finishedAt: run.endedAt,
    progress: workflowProgress(details.get(run.id)),
  }));
}

/**
 * Active tasks first (newest started first), then the few that finished within `recentMs`
 * (newest finished first). Older finished runs belong to the screens, not to this panel.
 */
export function mergeTasks(
  items: readonly TaskItem[],
  now: number,
  recentMs: number = RECENT_TASK_MS,
  recentLimit: number = RECENT_TASK_LIMIT,
): { active: TaskItem[]; recent: TaskItem[] } {
  const active = items
    .filter((item) => item.active)
    .sort((a, b) => b.startedAt - a.startedAt || a.key.localeCompare(b.key));
  const recent = items
    .filter((item) => !item.active && item.finishedAt !== null && now - item.finishedAt <= recentMs)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0) || a.key.localeCompare(b.key))
    .slice(0, Math.max(0, recentLimit));
  return { active, recent };
}

export function isTaskActive(items: readonly TaskItem[]): boolean {
  return items.some((item) => item.active);
}
