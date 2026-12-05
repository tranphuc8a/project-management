/**
 * Workflow graph model and validation (pure, no I/O).
 *
 * A workflow is a directed acyclic graph of LOCAL nodes (a saved action or a user-configured
 * script). There is deliberately no remote target anywhere: any property that smells like one
 * (`url`, `host`, `ssh`, `remote`, ...) is rejected with an explicit error.
 */

import {
  collectExpressionRefs,
  collectTemplateRefs,
  parseCondition,
  type NodeValueRef,
} from './expression';

export type WorkflowNodeType = 'action' | 'script';

/** `success` (default): every predecessor succeeded. `failure`: a predecessor failed. */
export type NodeConditionKeyword = 'success' | 'failure' | 'always';
export type NodeCondition = NodeConditionKeyword | { readonly expression: string };

export interface ScriptSpec {
  /** Executed directly (no shell) with `args`; templates in `args` are substituted per argument. */
  executable: string;
  args?: string[];
  /** Relative paths resolve against the workflow's project; the host enforces containment. */
  workingDirectory?: string;
}

export interface NodeRetryPolicy {
  /** Total attempts, first one included. */
  maxAttempts: number;
  delayMs?: number;
}

export interface WorkflowNode {
  id: string;
  name?: string;
  type: WorkflowNodeType;
  actionId?: string;
  script?: ScriptSpec;
  /** Extra environment values; `${nodes.<id>.output}` style templates are substituted. */
  env?: Record<string, string>;
  timeoutMs?: number;
  retry?: NodeRetryPolicy;
  condition?: NodeCondition;
  /** A failure of this node (after retries) does not fail the whole run. */
  allowFailure?: boolean;
  /** Label for nodes meant to run side by side; members must not depend on each other. */
  parallelGroup?: string;
}

export interface WorkflowEdge {
  from: string;
  to: string;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface WorkflowValidationIssue {
  path: string;
  message: string;
}

export class WorkflowValidationError extends Error {
  readonly issues: readonly WorkflowValidationIssue[];

  constructor(issues: readonly WorkflowValidationIssue[]) {
    super(
      `Invalid workflow: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')}`,
    );
    this.name = 'WorkflowValidationError';
    this.issues = Object.freeze([...issues]);
  }
}

export const MAX_WORKFLOW_NODES = 200;
export const NODE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Property names that would point a node at another machine. */
export const REMOTE_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'url',
  'uri',
  'host',
  'hostname',
  'ssh',
  'remote',
  'remotehost',
  'server',
  'target',
  'targets',
  'address',
  'endpoint',
  'port',
  'user',
  'username',
  'agent',
  'machine',
  'cluster',
  'container',
]);

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

class Issues {
  readonly list: WorkflowValidationIssue[] = [];
  add(path: string, message: string): void {
    this.list.push({ path, message });
  }
}

function checkKeys(raw: Raw, allowed: readonly string[], path: string, issues: Issues): void {
  for (const key of Object.keys(raw)) {
    if (allowed.includes(key)) continue;
    if (REMOTE_PROPERTY_NAMES.has(key.toLowerCase())) {
      issues.add(
        `${path}.${key}`,
        `Remote execution targets are not supported ("${key}"); workflows run on this machine only.`,
      );
    } else {
      issues.add(`${path}.${key}`, `Unknown property "${key}".`);
    }
  }
}

const hasNul = (value: string): boolean => value.includes('\0');

function readString(
  value: unknown,
  path: string,
  issues: Issues,
  options: { max: number; allowEmpty?: boolean },
): string | undefined {
  if (typeof value !== 'string') {
    issues.add(path, 'Must be a string.');
    return undefined;
  }
  if (!options.allowEmpty && value.trim() === '') {
    issues.add(path, 'Must not be empty.');
    return undefined;
  }
  if (value.length > options.max) {
    issues.add(path, `Must be at most ${options.max} characters.`);
    return undefined;
  }
  if (hasNul(value)) {
    issues.add(path, 'Must not contain NUL.');
    return undefined;
  }
  return value;
}

function readInt(
  value: unknown,
  path: string,
  issues: Issues,
  min: number,
  max: number,
): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    issues.add(path, `Must be an integer between ${min} and ${max}.`);
    return undefined;
  }
  return value;
}

function parseScript(raw: unknown, path: string, issues: Issues): ScriptSpec | undefined {
  if (!isRecord(raw)) {
    issues.add(path, 'Must be an object with an executable.');
    return undefined;
  }
  checkKeys(raw, ['executable', 'args', 'workingDirectory'], path, issues);
  const executable = readString(raw.executable, `${path}.executable`, issues, { max: 4096 });
  const script: { executable: string; args?: string[]; workingDirectory?: string } = {
    executable: executable ?? '',
  };
  if (raw.args !== undefined) {
    if (!Array.isArray(raw.args) || raw.args.length > 200) {
      issues.add(`${path}.args`, 'Must be an array of at most 200 strings.');
    } else {
      const args: string[] = [];
      raw.args.forEach((arg: unknown, index) => {
        const value = readString(arg, `${path}.args[${index}]`, issues, {
          max: 8192,
          allowEmpty: true,
        });
        if (value !== undefined) args.push(value);
      });
      script.args = args;
    }
  }
  if (raw.workingDirectory !== undefined) {
    const cwd = readString(raw.workingDirectory, `${path}.workingDirectory`, issues, {
      max: 4096,
    });
    if (cwd !== undefined) script.workingDirectory = cwd;
  }
  return script;
}

function parseCondDeclaration(
  raw: unknown,
  path: string,
  issues: Issues,
): NodeCondition | undefined {
  if (raw === 'success' || raw === 'failure' || raw === 'always') return raw;
  if (isRecord(raw)) {
    checkKeys(raw, ['expression'], path, issues);
    const expression = readString(raw.expression, `${path}.expression`, issues, { max: 1000 });
    if (expression === undefined) return undefined;
    try {
      parseCondition(expression);
    } catch (error) {
      issues.add(`${path}.expression`, error instanceof Error ? error.message : String(error));
      return undefined;
    }
    return { expression };
  }
  issues.add(path, 'Must be "success", "failure", "always" or { expression }.');
  return undefined;
}

function parseNode(raw: unknown, index: number, issues: Issues): WorkflowNode | undefined {
  const path = `nodes[${index}]`;
  if (!isRecord(raw)) {
    issues.add(path, 'Must be an object.');
    return undefined;
  }
  checkKeys(
    raw,
    [
      'id',
      'name',
      'type',
      'actionId',
      'script',
      'env',
      'timeoutMs',
      'retry',
      'condition',
      'allowFailure',
      'parallelGroup',
    ],
    path,
    issues,
  );
  const idText = typeof raw.id === 'string' ? raw.id : undefined;
  if (idText === undefined || !NODE_ID_PATTERN.test(idText)) {
    issues.add(`${path}.id`, 'Must match [A-Za-z0-9_-] and be 1-64 characters.');
    return undefined;
  }
  const node: WorkflowNode = { id: idText, type: 'action' };
  if (raw.name !== undefined) {
    const name = readString(raw.name, `${path}.name`, issues, { max: 200 });
    if (name !== undefined) node.name = name;
  }
  if (raw.type !== 'action' && raw.type !== 'script') {
    issues.add(`${path}.type`, 'Must be "action" or "script".');
    return node;
  }
  node.type = raw.type;
  if (raw.type === 'action') {
    if (raw.script !== undefined)
      issues.add(`${path}.script`, 'An action node cannot have a script.');
    const actionId = readString(raw.actionId, `${path}.actionId`, issues, { max: 200 });
    if (actionId !== undefined) node.actionId = actionId;
  } else {
    if (raw.actionId !== undefined) {
      issues.add(`${path}.actionId`, 'A script node cannot reference an action.');
    }
    const script = parseScript(raw.script, `${path}.script`, issues);
    if (script !== undefined) node.script = script;
  }
  if (raw.env !== undefined) {
    if (!isRecord(raw.env)) {
      issues.add(`${path}.env`, 'Must be an object of string values.');
    } else {
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw.env)) {
        if (!ENV_KEY_PATTERN.test(key)) {
          issues.add(`${path}.env.${key}`, 'Environment names must match [A-Za-z_][A-Za-z0-9_]*.');
          continue;
        }
        const text = readString(value, `${path}.env.${key}`, issues, {
          max: 8192,
          allowEmpty: true,
        });
        if (text !== undefined) env[key] = text;
      }
      node.env = env;
    }
  }
  if (raw.timeoutMs !== undefined) {
    const timeout = readInt(raw.timeoutMs, `${path}.timeoutMs`, issues, 1, 86_400_000);
    if (timeout !== undefined) node.timeoutMs = timeout;
  }
  if (raw.retry !== undefined) {
    if (!isRecord(raw.retry)) {
      issues.add(`${path}.retry`, 'Must be an object { maxAttempts, delayMs? }.');
    } else {
      checkKeys(raw.retry, ['maxAttempts', 'delayMs'], `${path}.retry`, issues);
      const maxAttempts = readInt(
        raw.retry.maxAttempts,
        `${path}.retry.maxAttempts`,
        issues,
        1,
        10,
      );
      const retry: NodeRetryPolicy = { maxAttempts: maxAttempts ?? 1 };
      if (raw.retry.delayMs !== undefined) {
        const delay = readInt(raw.retry.delayMs, `${path}.retry.delayMs`, issues, 0, 3_600_000);
        if (delay !== undefined) retry.delayMs = delay;
      }
      node.retry = retry;
    }
  }
  if (raw.condition !== undefined) {
    const condition = parseCondDeclaration(raw.condition, `${path}.condition`, issues);
    if (condition !== undefined) node.condition = condition;
  }
  if (raw.allowFailure !== undefined) {
    if (typeof raw.allowFailure !== 'boolean') {
      issues.add(`${path}.allowFailure`, 'Must be a boolean.');
    } else {
      node.allowFailure = raw.allowFailure;
    }
  }
  if (raw.parallelGroup !== undefined) {
    const group = readString(raw.parallelGroup, `${path}.parallelGroup`, issues, { max: 100 });
    if (group !== undefined) node.parallelGroup = group;
  }
  return node;
}

/** Ids of every transitive predecessor of each node (graph must be acyclic). */
function computeAncestors(
  ids: readonly string[],
  predecessors: ReadonlyMap<string, readonly string[]>,
  order: readonly string[],
): Map<string, Set<string>> {
  const ancestors = new Map<string, Set<string>>();
  for (const id of order) {
    const set = new Set<string>();
    for (const parent of predecessors.get(id) ?? []) {
      set.add(parent);
      for (const grand of ancestors.get(parent) ?? []) set.add(grand);
    }
    ancestors.set(id, set);
  }
  for (const id of ids) if (!ancestors.has(id)) ancestors.set(id, new Set());
  return ancestors;
}

/** Topological order (Kahn). `cycle` lists the nodes that could not be ordered. */
export function topologicalOrder(graph: WorkflowGraph): { order: string[]; cycle: string[] } {
  const indegree = new Map<string, number>();
  const successors = new Map<string, string[]>();
  for (const node of graph.nodes) {
    indegree.set(node.id, 0);
    successors.set(node.id, []);
  }
  for (const edge of graph.edges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    successors.get(edge.from)?.push(edge.to);
  }
  const queue = graph.nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id);
  const order: string[] = [];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const id = queue[cursor] as string;
    order.push(id);
    for (const next of successors.get(id) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  const ordered = new Set(order);
  return { order, cycle: graph.nodes.map((node) => node.id).filter((id) => !ordered.has(id)) };
}

/** Where a node's templates and condition mention other nodes. */
export function nodeReferences(node: WorkflowNode): NodeValueRef[] {
  const refs: NodeValueRef[] = [];
  for (const arg of node.script?.args ?? []) refs.push(...collectTemplateRefs(arg));
  if (node.script) refs.push(...collectTemplateRefs(node.script.executable));
  for (const value of Object.values(node.env ?? {})) refs.push(...collectTemplateRefs(value));
  if (node.script?.workingDirectory) {
    refs.push(...collectTemplateRefs(node.script.workingDirectory));
  }
  if (typeof node.condition === 'object') {
    refs.push(...collectExpressionRefs(parseCondition(node.condition.expression)));
  }
  return refs;
}

/**
 * Validates an untrusted definition and returns a normalised copy. Throws
 * `WorkflowValidationError` listing every problem found.
 */
export function validateWorkflowGraph(input: unknown): WorkflowGraph {
  const issues = new Issues();
  if (!isRecord(input))
    throw new WorkflowValidationError([{ path: '', message: 'Must be an object.' }]);
  checkKeys(input, ['nodes', 'edges'], '', issues);

  const rawNodes = input.nodes;
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    issues.add('nodes', 'Must be a non-empty array.');
  } else if (rawNodes.length > MAX_WORKFLOW_NODES) {
    issues.add('nodes', `At most ${MAX_WORKFLOW_NODES} nodes are allowed.`);
  }
  const rawEdges = input.edges ?? [];
  if (!Array.isArray(rawEdges)) issues.add('edges', 'Must be an array.');

  const nodes: WorkflowNode[] = [];
  const known = new Set<string>();
  if (Array.isArray(rawNodes) && rawNodes.length <= MAX_WORKFLOW_NODES) {
    rawNodes.forEach((raw: unknown, index) => {
      const node = parseNode(raw, index, issues);
      if (!node) return;
      if (known.has(node.id)) {
        issues.add(`nodes[${index}].id`, `Duplicate node id "${node.id}".`);
        return;
      }
      known.add(node.id);
      nodes.push(node);
    });
  }

  const edges: WorkflowEdge[] = [];
  const seenEdges = new Set<string>();
  if (Array.isArray(rawEdges)) {
    rawEdges.forEach((raw: unknown, index) => {
      const path = `edges[${index}]`;
      if (!isRecord(raw)) {
        issues.add(path, 'Must be an object { from, to }.');
        return;
      }
      checkKeys(raw, ['from', 'to'], path, issues);
      const { from, to } = raw;
      if (typeof from !== 'string' || typeof to !== 'string') {
        issues.add(path, '"from" and "to" must be node ids.');
        return;
      }
      if (!known.has(from)) issues.add(`${path}.from`, `Unknown node "${from}".`);
      if (!known.has(to)) issues.add(`${path}.to`, `Unknown node "${to}".`);
      if (!known.has(from) || !known.has(to)) return;
      if (from === to) {
        issues.add(path, `Node "${from}" cannot depend on itself (cycle).`);
        return;
      }
      const key = `${from}\0${to}`;
      if (seenEdges.has(key)) return;
      seenEdges.add(key);
      edges.push({ from, to });
    });
  }

  if (issues.list.length > 0) throw new WorkflowValidationError(issues.list);

  const graph: WorkflowGraph = { nodes, edges };
  const { order, cycle } = topologicalOrder(graph);
  if (cycle.length > 0) {
    throw new WorkflowValidationError([
      { path: 'edges', message: `The graph contains a cycle involving: ${cycle.join(', ')}.` },
    ]);
  }

  const predecessors = new Map<string, string[]>();
  for (const edge of edges) {
    predecessors.set(edge.to, [...(predecessors.get(edge.to) ?? []), edge.from]);
  }
  const ancestors = computeAncestors(
    nodes.map((node) => node.id),
    predecessors,
    order,
  );

  nodes.forEach((node, index) => {
    for (const ref of nodeReferences(node)) {
      if (ref.malformed) {
        issues.add(`nodes[${index}]`, `Malformed node reference "${ref.text}".`);
      } else if (!known.has(ref.nodeId)) {
        issues.add(`nodes[${index}]`, `Reference to unknown node "${ref.nodeId}".`);
      } else if (!ancestors.get(node.id)?.has(ref.nodeId)) {
        issues.add(
          `nodes[${index}]`,
          `"${ref.text}" must refer to a node that runs before "${node.id}" (a transitive dependency).`,
        );
      }
    }
  });

  const groups = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.parallelGroup === undefined) continue;
    groups.set(node.parallelGroup, [...(groups.get(node.parallelGroup) ?? []), node.id]);
  }
  for (const [group, members] of groups) {
    for (const left of members) {
      for (const right of members) {
        if (left !== right && ancestors.get(right)?.has(left)) {
          issues.add(
            'nodes',
            `Parallel group "${group}" contains "${left}" and "${right}", which depend on each other.`,
          );
        }
      }
    }
  }

  if (issues.list.length > 0) throw new WorkflowValidationError(issues.list);
  return graph;
}
