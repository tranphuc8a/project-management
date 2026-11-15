import type { DatabaseSync } from "node:sqlite";

export type EnvironmentProfileKind = "development" | "testing" | "staging" | "production" | "custom";

export interface EnvironmentProfile {
  id: number;
  projectId: number;
  name: string;
  kind: EnvironmentProfileKind;
  isActive: boolean;
}

export interface EnvironmentVariable {
  key: string;
  value: string;
  isRequired: boolean;
  isSecret: boolean;
}

export class NotFoundError extends Error {}
export class DuplicateNameError extends Error {}

interface ProfileRow {
  id: number;
  project_id: number;
  name: string;
  kind: EnvironmentProfileKind;
}

export class EnvironmentRepository {
  constructor(private readonly db: DatabaseSync) {}

  listProfiles(projectId: number): EnvironmentProfile[] {
    const activeId = this.getActiveProfileId(projectId);
    const rows = this.db
      .prepare("SELECT * FROM environment_profiles WHERE project_id = ? ORDER BY name COLLATE NOCASE")
      .all(projectId) as unknown as ProfileRow[];
    return rows.map((row) => this.hydrateProfile(row, activeId));
  }

  createProfile(projectId: number, name: string, kind: EnvironmentProfileKind): EnvironmentProfile {
    this.assertProfileNameAvailable(projectId, name);
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        "INSERT INTO environment_profiles (project_id, name, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(projectId, name, kind, now, now);
    return this.getProfile(Number(result.lastInsertRowid));
  }

  getProfile(profileId: number): EnvironmentProfile {
    const row = this.db.prepare("SELECT * FROM environment_profiles WHERE id = ?").get(profileId) as
      | ProfileRow
      | undefined;
    if (!row) throw new NotFoundError(`Environment profile ${profileId} not found`);
    const activeId = this.getActiveProfileId(row.project_id);
    return this.hydrateProfile(row, activeId);
  }

  updateProfile(
    profileId: number,
    updates: { name?: string; kind?: EnvironmentProfileKind },
  ): EnvironmentProfile {
    const existing = this.getProfile(profileId);
    if (updates.name !== undefined) this.assertProfileNameAvailable(existing.projectId, updates.name, profileId);

    this.db
      .prepare("UPDATE environment_profiles SET name = ?, kind = ?, updated_at = ? WHERE id = ?")
      .run(updates.name ?? existing.name, updates.kind ?? existing.kind, new Date().toISOString(), profileId);

    return this.getProfile(profileId);
  }

  deleteProfile(profileId: number): { wasActive: boolean } {
    const existing = this.getProfile(profileId);
    this.db.prepare("DELETE FROM environment_profiles WHERE id = ?").run(profileId);
    // ON DELETE SET NULL on projects.default_environment_profile_id already
    // cleared the pointer at the DB level if this was the active profile;
    // `wasActive` just reports that fact back to the caller (Edge Cases).
    return { wasActive: existing.isActive };
  }

  setActiveProfile(projectId: number, profileId: number | null): void {
    if (profileId !== null) {
      const profile = this.getProfile(profileId);
      if (profile.projectId !== projectId) {
        throw new NotFoundError(`Profile ${profileId} does not belong to project ${projectId}`);
      }
    }
    this.db
      .prepare("UPDATE projects SET default_environment_profile_id = ? WHERE id = ?")
      .run(profileId, projectId);
  }

  getProfileVariables(profileId: number): EnvironmentVariable[] {
    return this.getVariables("profile", profileId);
  }

  replaceProfileVariables(profileId: number, variables: EnvironmentVariable[]): EnvironmentVariable[] {
    this.getProfile(profileId); // throws if missing
    return this.replaceVariables("profile", profileId, variables);
  }

  getProjectDefaultVariables(projectId: number): EnvironmentVariable[] {
    return this.getVariables("project_default", projectId);
  }

  replaceProjectDefaultVariables(projectId: number, variables: EnvironmentVariable[]): EnvironmentVariable[] {
    return this.replaceVariables("project_default", projectId, variables);
  }

  private getVariables(scope: "profile" | "project_default", ownerId: number): EnvironmentVariable[] {
    const column = scope === "profile" ? "profile_id" : "project_id";
    const rows = this.db
      .prepare(
        `SELECT key, value, is_required as isRequired, is_secret as isSecret FROM environment_variables WHERE scope = ? AND ${column} = ? ORDER BY key`,
      )
      .all(scope, ownerId) as Array<{ key: string; value: string; isRequired: number; isSecret: number }>;
    return rows.map((r) => ({
      key: r.key,
      value: r.value,
      isRequired: Boolean(r.isRequired),
      isSecret: Boolean(r.isSecret),
    }));
  }

  private replaceVariables(
    scope: "profile" | "project_default",
    ownerId: number,
    variables: EnvironmentVariable[],
  ): EnvironmentVariable[] {
    const column = scope === "profile" ? "profile_id" : "project_id";
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(`DELETE FROM environment_variables WHERE scope = ? AND ${column} = ?`)
        .run(scope, ownerId);

      const insert = this.db.prepare(
        `INSERT INTO environment_variables (scope, ${column}, key, value, is_required, is_secret)
         VALUES (@scope, @ownerId, @key, @value, @isRequired, @isSecret)`,
      );
      const seen = new Set<string>();
      for (const variable of variables) {
        if (seen.has(variable.key)) continue; // last-wins would need extra logic; first occurrence wins, keeps it simple
        seen.add(variable.key);
        insert.run({
          scope,
          ownerId,
          key: variable.key,
          value: variable.value,
          isRequired: variable.isRequired ? 1 : 0,
          isSecret: variable.isSecret ? 1 : 0,
        });
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.getVariables(scope, ownerId);
  }

  private getActiveProfileId(projectId: number): number | null {
    const row = this.db
      .prepare("SELECT default_environment_profile_id as id FROM projects WHERE id = ?")
      .get(projectId) as { id: number | null } | undefined;
    return row?.id ?? null;
  }

  private assertProfileNameAvailable(projectId: number, name: string, excludingId?: number): void {
    const row = this.db
      .prepare("SELECT id FROM environment_profiles WHERE project_id = ? AND name = ? AND id != ?")
      .get(projectId, name, excludingId ?? -1) as { id: number } | undefined;
    if (row) throw new DuplicateNameError(`A profile named "${name}" already exists on this project`);
  }

  private hydrateProfile(row: ProfileRow, activeProfileId: number | null): EnvironmentProfile {
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      kind: row.kind,
      isActive: row.id === activeProfileId,
    };
  }
}
