import type { DatabaseSync } from "node:sqlite";
import { ACTION_CATEGORIES } from "../config/migrations.js";

export type ActionCategory = (typeof ACTION_CATEGORIES)[number];

export interface Action {
  id: number;
  projectId: number;
  name: string;
  description: string | null;
  category: ActionCategory;
  command: string;
  arguments: string[];
  workingDirectory: string | null;
  environmentProfileId: number | null;
  envOverrides: Record<string, string>;
  timeoutMs: number | null;
  allowConcurrent: boolean;
  preActionIds: number[];
  postActionIds: number[];
  successExitCodes: number[];
  retryCount: number;
  retryDelayMs: number;
  requiresConfirmation: boolean;
  /** Ports the action's process is expected to listen on — checked before it starts (FR-017). */
  expectedPorts: number[];
}

export type ActionInput = Omit<Action, "id" | "projectId">;

/** One action's claim on a port, for associating ports with projects (FR-018). */
export interface PortExpectation {
  port: number;
  actionId: number;
  actionName: string;
  projectId: number;
  projectName: string;
}

export const MAX_EXPECTED_PORTS = 20;

export class NotFoundError extends Error {}
export class DuplicateNameError extends Error {}
export class ValidationError extends Error {}

interface Row {
  id: number;
  project_id: number;
  name: string;
  description: string | null;
  category: ActionCategory;
  command: string;
  arguments_json: string;
  working_directory: string | null;
  environment_profile_id: number | null;
  env_overrides_json: string;
  timeout_ms: number | null;
  allow_concurrent: number;
  pre_action_ids_json: string;
  post_action_ids_json: string;
  success_exit_codes_json: string;
  retry_count: number;
  retry_delay_ms: number;
  requires_confirmation: number;
  expected_ports_json: string;
}

const DEFAULTS: Omit<ActionInput, "name" | "category" | "command"> = {
  description: null,
  arguments: [],
  workingDirectory: null,
  environmentProfileId: null,
  envOverrides: {},
  timeoutMs: null,
  allowConcurrent: true,
  preActionIds: [],
  postActionIds: [],
  successExitCodes: [0],
  retryCount: 0,
  retryDelayMs: 0,
  requiresConfirmation: false,
  expectedPorts: [],
};

export class ActionRepository {
  constructor(private readonly db: DatabaseSync) {}

  listByProject(projectId: number): Action[] {
    const rows = this.db
      .prepare("SELECT * FROM actions WHERE project_id = ? ORDER BY name COLLATE NOCASE")
      .all(projectId) as unknown as Row[];
    return rows.map(hydrate);
  }

  get(id: number): Action {
    const row = this.db.prepare("SELECT * FROM actions WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new NotFoundError(`Action ${id} not found`);
    return hydrate(row);
  }

  find(id: number): Action | null {
    const row = this.db.prepare("SELECT * FROM actions WHERE id = ?").get(id) as Row | undefined;
    return row ? hydrate(row) : null;
  }

  /** Every port any action expects, with the action and project it belongs to. */
  listPortExpectations(): PortExpectation[] {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.name, a.expected_ports_json, p.id AS project_id, p.name AS project_name
         FROM actions a JOIN projects p ON p.id = a.project_id
         WHERE a.expected_ports_json != '[]'`,
      )
      .all() as Array<{ id: number; name: string; expected_ports_json: string; project_id: number; project_name: string }>;
    return rows.flatMap((row) =>
      (JSON.parse(row.expected_ports_json) as number[]).map((port) => ({
        port,
        actionId: row.id,
        actionName: row.name,
        projectId: row.project_id,
        projectName: row.project_name,
      })),
    );
  }

  create(projectId: number, input: Partial<ActionInput>): Action {
    const merged = { ...DEFAULTS, ...input } as ActionInput;
    validate(merged);
    this.assertNameAvailable(projectId, merged.name);

    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO actions (
          project_id, name, description, category, command, arguments_json, working_directory,
          environment_profile_id, env_overrides_json, timeout_ms, allow_concurrent,
          pre_action_ids_json, post_action_ids_json, success_exit_codes_json, retry_count,
          retry_delay_ms, requires_confirmation, expected_ports_json, created_at, updated_at
        ) VALUES (
          @projectId, @name, @description, @category, @command, @argumentsJson, @workingDirectory,
          @environmentProfileId, @envOverridesJson, @timeoutMs, @allowConcurrent,
          @preActionIdsJson, @postActionIdsJson, @successExitCodesJson, @retryCount,
          @retryDelayMs, @requiresConfirmation, @expectedPortsJson, @createdAt, @updatedAt
        )`,
      )
      .run({ ...toParams(merged), projectId, createdAt: now, updatedAt: now });

    return this.get(Number(result.lastInsertRowid));
  }

  update(id: number, input: Partial<ActionInput>): Action {
    const existing = this.get(id);
    const merged: ActionInput = { ...existing, ...input };
    validate(merged);
    if (input.name !== undefined) this.assertNameAvailable(existing.projectId, input.name, id);

    this.db
      .prepare(
        `UPDATE actions SET
          name = @name, description = @description, category = @category, command = @command,
          arguments_json = @argumentsJson, working_directory = @workingDirectory,
          environment_profile_id = @environmentProfileId, env_overrides_json = @envOverridesJson,
          timeout_ms = @timeoutMs, allow_concurrent = @allowConcurrent,
          pre_action_ids_json = @preActionIdsJson, post_action_ids_json = @postActionIdsJson,
          success_exit_codes_json = @successExitCodesJson, retry_count = @retryCount,
          retry_delay_ms = @retryDelayMs, requires_confirmation = @requiresConfirmation,
          expected_ports_json = @expectedPortsJson, updated_at = @updatedAt
        WHERE id = @id`,
      )
      .run({ ...toParams(merged), updatedAt: new Date().toISOString(), id });

    return this.get(id);
  }

  delete(id: number): void {
    this.get(id);
    this.db.prepare("DELETE FROM actions WHERE id = ?").run(id);
  }

  private assertNameAvailable(projectId: number, name: string, excludingId = -1): void {
    const row = this.db
      .prepare("SELECT id FROM actions WHERE project_id = ? AND name = ? AND id != ?")
      .get(projectId, name, excludingId);
    if (row) throw new DuplicateNameError(`An action named "${name}" already exists in this project`);
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isIdArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((v) => Number.isInteger(v));
}

function validate(input: ActionInput): void {
  if (typeof input.name !== "string" || !input.name.trim()) throw new ValidationError("name is required");
  if (!ACTION_CATEGORIES.includes(input.category)) {
    throw new ValidationError(`category must be one of: ${ACTION_CATEGORIES.join(", ")}`);
  }
  if (typeof input.command !== "string" || !input.command.trim()) {
    throw new ValidationError("command is required");
  }
  // Arguments are always a literal argv list — a single shell string is never accepted (FR-024).
  if (!isStringArray(input.arguments)) throw new ValidationError("arguments must be an array of strings");
  if (
    typeof input.envOverrides !== "object" ||
    input.envOverrides === null ||
    !Object.values(input.envOverrides).every((v) => typeof v === "string")
  ) {
    throw new ValidationError("envOverrides must be an object of string values");
  }
  if (input.timeoutMs !== null && !(Number.isInteger(input.timeoutMs) && input.timeoutMs > 0)) {
    throw new ValidationError("timeoutMs must be a positive integer or null");
  }
  if (!isIdArray(input.preActionIds) || !isIdArray(input.postActionIds)) {
    throw new ValidationError("preActionIds and postActionIds must be arrays of action ids");
  }
  if (!isIdArray(input.successExitCodes) || input.successExitCodes.length === 0) {
    throw new ValidationError("successExitCodes must be a non-empty array of integers");
  }
  if (!Number.isInteger(input.retryCount) || input.retryCount < 0) {
    throw new ValidationError("retryCount must be a non-negative integer");
  }
  if (!Number.isInteger(input.retryDelayMs) || input.retryDelayMs < 0) {
    throw new ValidationError("retryDelayMs must be a non-negative integer");
  }
  const ports = input.expectedPorts;
  if (
    !Array.isArray(ports) ||
    ports.length > MAX_EXPECTED_PORTS ||
    !ports.every((p) => Number.isInteger(p) && p >= 1 && p <= 65_535) ||
    new Set(ports).size !== ports.length
  ) {
    throw new ValidationError(`expectedPorts must be up to ${MAX_EXPECTED_PORTS} distinct port numbers (1–65535)`);
  }
}

function toParams(input: ActionInput) {
  return {
    name: input.name.trim(),
    description: input.description ?? null,
    category: input.category,
    command: input.command.trim(),
    argumentsJson: JSON.stringify(input.arguments),
    workingDirectory: input.workingDirectory || null,
    environmentProfileId: input.environmentProfileId ?? null,
    envOverridesJson: JSON.stringify(input.envOverrides),
    timeoutMs: input.timeoutMs ?? null,
    allowConcurrent: input.allowConcurrent ? 1 : 0,
    preActionIdsJson: JSON.stringify(input.preActionIds),
    postActionIdsJson: JSON.stringify(input.postActionIds),
    successExitCodesJson: JSON.stringify(input.successExitCodes),
    retryCount: input.retryCount,
    retryDelayMs: input.retryDelayMs,
    requiresConfirmation: input.requiresConfirmation ? 1 : 0,
    expectedPortsJson: JSON.stringify(input.expectedPorts),
  };
}

function hydrate(row: Row): Action {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    category: row.category,
    command: row.command,
    arguments: JSON.parse(row.arguments_json),
    workingDirectory: row.working_directory,
    environmentProfileId: row.environment_profile_id,
    envOverrides: JSON.parse(row.env_overrides_json),
    timeoutMs: row.timeout_ms,
    allowConcurrent: Boolean(row.allow_concurrent),
    preActionIds: JSON.parse(row.pre_action_ids_json),
    postActionIds: JSON.parse(row.post_action_ids_json),
    successExitCodes: JSON.parse(row.success_exit_codes_json),
    retryCount: row.retry_count,
    retryDelayMs: row.retry_delay_ms,
    requiresConfirmation: Boolean(row.requires_confirmation),
    expectedPorts: JSON.parse(row.expected_ports_json),
  };
}
