import type { DatabaseSync } from "node:sqlite";
import type { TerminalShellId } from "../host/types.js";

export interface TerminalProfile {
  id: number;
  name: string;
  shell: TerminalShellId;
  executable: string | null;
  arguments: string[];
  workingDirectory: string | null;
  envVars: Record<string, string>;
  startupCommand: string | null;
  fontFamily: string | null;
  fontSize: number | null;
  theme: string | null;
  projectId: number | null;
}

export type TerminalProfileInput = Omit<TerminalProfile, "id">;
export type TerminalProfileUpdateInput = Partial<TerminalProfileInput>;

const SHELL_VALUES: TerminalShellId[] = [
  "windows-cmd",
  "powershell",
  "powershell7",
  "git-bash",
  "wsl-ubuntu",
  "linux-bash",
  "zsh",
  "fish",
  "docker-exec",
  "ssh-remote",
];

export class DuplicateNameError extends Error {}
export class NotFoundError extends Error {}
export class ValidationError extends Error {}

interface Row {
  id: number;
  name: string;
  shell: TerminalShellId;
  executable: string | null;
  arguments_json: string;
  working_directory: string | null;
  env_vars_json: string;
  startup_command: string | null;
  font_family: string | null;
  font_size: number | null;
  theme: string | null;
  project_id: number | null;
}

export class TerminalProfileRepository {
  constructor(private readonly db: DatabaseSync) {}

  list(): TerminalProfile[] {
    const rows = this.db.prepare("SELECT * FROM terminal_profiles ORDER BY name COLLATE NOCASE").all() as unknown as Row[];
    return rows.map((r) => this.hydrate(r));
  }

  get(id: number): TerminalProfile {
    const row = this.db.prepare("SELECT * FROM terminal_profiles WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new NotFoundError(`Terminal profile ${id} not found`);
    return this.hydrate(row);
  }

  create(input: TerminalProfileInput): TerminalProfile {
    this.validate(input);
    this.assertNameAvailable(input.name);
    const now = new Date().toISOString();

    const result = this.db
      .prepare(
        `INSERT INTO terminal_profiles (
          name, shell, executable, arguments_json, working_directory, env_vars_json,
          startup_command, font_family, font_size, theme, project_id, created_at, updated_at
        ) VALUES (
          @name, @shell, @executable, @argumentsJson, @workingDirectory, @envVarsJson,
          @startupCommand, @fontFamily, @fontSize, @theme, @projectId, @createdAt, @updatedAt
        )`,
      )
      .run({ ...this.toParams(input), createdAt: now, updatedAt: now });

    return this.get(Number(result.lastInsertRowid));
  }

  update(id: number, input: TerminalProfileUpdateInput): TerminalProfile {
    const existing = this.get(id);
    if (input.name !== undefined) this.assertNameAvailable(input.name, id);
    if (input.shell !== undefined) this.validateShell(input.shell);

    const merged: TerminalProfileInput = { ...existing, ...input };
    this.db
      .prepare(
        `UPDATE terminal_profiles SET
          name = @name, shell = @shell, executable = @executable, arguments_json = @argumentsJson,
          working_directory = @workingDirectory, env_vars_json = @envVarsJson,
          startup_command = @startupCommand, font_family = @fontFamily, font_size = @fontSize,
          theme = @theme, project_id = @projectId, updated_at = @updatedAt
        WHERE id = @id`,
      )
      .run({ ...this.toParams(merged), updatedAt: new Date().toISOString(), id });

    return this.get(id);
  }

  delete(id: number): void {
    this.get(id);
    this.db.prepare("DELETE FROM terminal_profiles WHERE id = ?").run(id);
  }

  private validate(input: TerminalProfileInput): void {
    if (!input.name || !input.name.trim()) throw new ValidationError("name is required");
    this.validateShell(input.shell);
  }

  private validateShell(shell: TerminalShellId): void {
    if (!SHELL_VALUES.includes(shell)) {
      throw new ValidationError(`shell must be one of: ${SHELL_VALUES.join(", ")}`);
    }
  }

  private assertNameAvailable(name: string, excludingId?: number): void {
    const row = this.db
      .prepare("SELECT id FROM terminal_profiles WHERE name = ? AND id != ?")
      .get(name, excludingId ?? -1) as { id: number } | undefined;
    if (row) throw new DuplicateNameError(`A terminal profile named "${name}" already exists`);
  }

  private toParams(input: TerminalProfileInput) {
    return {
      name: input.name,
      shell: input.shell,
      executable: input.executable ?? null,
      argumentsJson: JSON.stringify(input.arguments ?? []),
      workingDirectory: input.workingDirectory ?? null,
      envVarsJson: JSON.stringify(input.envVars ?? {}),
      startupCommand: input.startupCommand ?? null,
      fontFamily: input.fontFamily ?? null,
      fontSize: input.fontSize ?? null,
      theme: input.theme ?? null,
      projectId: input.projectId ?? null,
    };
  }

  private hydrate(row: Row): TerminalProfile {
    return {
      id: row.id,
      name: row.name,
      shell: row.shell,
      executable: row.executable,
      arguments: JSON.parse(row.arguments_json || "[]"),
      workingDirectory: row.working_directory,
      envVars: JSON.parse(row.env_vars_json || "{}"),
      startupCommand: row.startup_command,
      fontFamily: row.font_family,
      fontSize: row.font_size,
      theme: row.theme,
      projectId: row.project_id,
    };
  }
}
