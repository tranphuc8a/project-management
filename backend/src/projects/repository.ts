import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";

export interface Project {
  id: number;
  name: string;
  description: string | null;
  repositoryPath: string | null;
  gitRemoteUrl: string | null;
  defaultBranch: string | null;
  projectType: string | null;
  language: string | null;
  framework: string | null;
  workingDirectory: string | null;
  defaultPort: number | null;
  defaultEnvironmentProfileId: number | null;
  defaultBuildCommand: string | null;
  defaultRunCommand: string | null;
  icon: string | null;
  tags: string[];
  isFavorite: boolean;
  workingDirectoryMissing: boolean;
  updatedAt: string;
}

export type ProjectInput = Partial<
  Omit<Project, "id" | "tags" | "workingDirectoryMissing" | "updatedAt"> & { tags: string[] }
> & { name: string };

export type ProjectUpdateInput = Partial<Omit<Project, "id" | "workingDirectoryMissing" | "updatedAt">>;

export class DuplicateNameError extends Error {}
export class NotFoundError extends Error {}
export class ValidationError extends Error {}

interface ProjectRow {
  id: number;
  name: string;
  description: string | null;
  repository_path: string | null;
  git_remote_url: string | null;
  default_branch: string | null;
  project_type: string | null;
  language: string | null;
  framework: string | null;
  working_directory: string | null;
  default_port: number | null;
  default_environment_profile_id: number | null;
  default_build_command: string | null;
  default_run_command: string | null;
  icon: string | null;
  is_favorite: number;
  updated_at: string;
}

export class ProjectRepository {
  constructor(private readonly db: DatabaseSync) {}

  list(): Project[] {
    const rows = this.db
      .prepare("SELECT * FROM projects ORDER BY name COLLATE NOCASE")
      .all() as unknown as ProjectRow[];
    return rows.map((row) => this.hydrate(row));
  }

  get(id: number): Project {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as
      | ProjectRow
      | undefined;
    if (!row) throw new NotFoundError(`Project ${id} not found`);
    return this.hydrate(row);
  }

  create(input: ProjectInput): Project {
    this.validate(input);
    this.assertNameAvailable(input.name);

    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO projects (
          name, description, repository_path, git_remote_url, default_branch, project_type,
          language, framework, working_directory, default_port, default_build_command,
          default_run_command, icon, is_favorite, created_at, updated_at
        ) VALUES (
          @name, @description, @repositoryPath, @gitRemoteUrl, @defaultBranch, @projectType,
          @language, @framework, @workingDirectory, @defaultPort, @defaultBuildCommand,
          @defaultRunCommand, @icon, @isFavorite, @createdAt, @updatedAt
        )`,
      )
      .run(this.toParams(input, now, now));

    const id = Number(result.lastInsertRowid);
    if (input.tags?.length) this.replaceTags(id, input.tags);
    return this.get(id);
  }

  update(id: number, input: ProjectUpdateInput): Project {
    const existing = this.get(id);
    if (input.name !== undefined) this.assertNameAvailable(input.name, id);
    if (input.defaultPort !== undefined && input.defaultPort !== null) {
      if (!Number.isInteger(input.defaultPort) || input.defaultPort < 1 || input.defaultPort > 65535) {
        throw new ValidationError("defaultPort must be an integer between 1 and 65535");
      }
    }

    const merged: ProjectInput = { ...existing, ...input, name: input.name ?? existing.name };
    const now = new Date().toISOString();
    const { createdAt: _createdAt, ...updateParams } = this.toParams(merged, existing.updatedAt, now);

    this.db
      .prepare(
        `UPDATE projects SET
          name = @name, description = @description, repository_path = @repositoryPath,
          git_remote_url = @gitRemoteUrl, default_branch = @defaultBranch,
          project_type = @projectType, language = @language, framework = @framework,
          working_directory = @workingDirectory, default_port = @defaultPort,
          default_build_command = @defaultBuildCommand, default_run_command = @defaultRunCommand,
          icon = @icon, is_favorite = @isFavorite, updated_at = @updatedAt
        WHERE id = @id`,
      )
      .run({ ...updateParams, id });

    if (input.tags !== undefined) this.replaceTags(id, input.tags);

    return this.get(id);
  }

  delete(id: number): void {
    this.get(id); // throws NotFoundError if missing
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  private assertNameAvailable(name: string, excludingId?: number): void {
    const row = this.db
      .prepare("SELECT id FROM projects WHERE name = ? AND id != ?")
      .get(name, excludingId ?? -1) as { id: number } | undefined;
    if (row) throw new DuplicateNameError(`A project named "${name}" already exists`);
  }

  private validate(input: ProjectInput): void {
    if (!input.name || !input.name.trim()) {
      throw new ValidationError("name is required");
    }
    if (input.defaultPort != null) {
      if (!Number.isInteger(input.defaultPort) || input.defaultPort < 1 || input.defaultPort > 65535) {
        throw new ValidationError("defaultPort must be an integer between 1 and 65535");
      }
    }
  }

  private replaceTags(projectId: number, tags: string[]): void {
    this.db.prepare("DELETE FROM project_tags WHERE project_id = ?").run(projectId);
    const insert = this.db.prepare("INSERT OR IGNORE INTO project_tags (project_id, tag) VALUES (?, ?)");
    for (const tag of new Set(tags.map((t) => t.trim()).filter(Boolean))) {
      insert.run(projectId, tag);
    }
  }

  private toParams(input: ProjectInput, createdAt: string, updatedAt: string) {
    return {
      name: input.name,
      description: input.description ?? null,
      repositoryPath: input.repositoryPath ?? null,
      gitRemoteUrl: input.gitRemoteUrl ?? null,
      defaultBranch: input.defaultBranch ?? null,
      projectType: input.projectType ?? null,
      language: input.language ?? null,
      framework: input.framework ?? null,
      workingDirectory: input.workingDirectory ?? null,
      defaultPort: input.defaultPort ?? null,
      defaultBuildCommand: input.defaultBuildCommand ?? null,
      defaultRunCommand: input.defaultRunCommand ?? null,
      icon: input.icon ?? null,
      isFavorite: input.isFavorite ? 1 : 0,
      createdAt,
      updatedAt,
    };
  }

  private hydrate(row: ProjectRow): Project {
    const tagRows = this.db
      .prepare("SELECT tag FROM project_tags WHERE project_id = ? ORDER BY tag")
      .all(row.id) as Array<{ tag: string }>;

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      repositoryPath: row.repository_path,
      gitRemoteUrl: row.git_remote_url,
      defaultBranch: row.default_branch,
      projectType: row.project_type,
      language: row.language,
      framework: row.framework,
      workingDirectory: row.working_directory,
      defaultPort: row.default_port,
      defaultEnvironmentProfileId: row.default_environment_profile_id,
      defaultBuildCommand: row.default_build_command,
      defaultRunCommand: row.default_run_command,
      icon: row.icon,
      tags: tagRows.map((t) => t.tag),
      isFavorite: Boolean(row.is_favorite),
      workingDirectoryMissing: row.working_directory ? !fs.existsSync(row.working_directory) : false,
      updatedAt: row.updated_at,
    };
  }
}
