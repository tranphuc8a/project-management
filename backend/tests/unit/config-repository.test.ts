import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { ConfigRepository, ValidationError } from "../../src/config/repository.js";
import { runMigrations } from "../../src/config/migrations.js";

describe("ConfigRepository", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
  });

  it("creates and returns default values when no row exists yet", () => {
    const repo = new ConfigRepository(db);
    const config = repo.get();
    expect(config.sidebarCollapsed).toBe(false);
    expect(config.bottomPanelSize).toBe(240);
    expect(config.defaultTerminalProfileId).toBeNull();
  });

  it("rejects a negative bottomPanelSize and leaves the stored row unchanged", () => {
    const repo = new ConfigRepository(db);
    const before = repo.get();
    expect(() => repo.update({ bottomPanelSize: -1 })).toThrow(ValidationError);
    expect(repo.get()).toEqual(before);
  });

  it("persists defaultTerminalProfileId", () => {
    const repo = new ConfigRepository(db);
    db.exec(
      "INSERT INTO terminal_profiles (name, shell, arguments_json, env_vars_json, created_at, updated_at) VALUES ('Default', 'powershell', '[]', '{}', '2026-01-01', '2026-01-01')",
    );
    const updated = repo.update({ defaultTerminalProfileId: 1 });
    expect(updated.defaultTerminalProfileId).toBe(1);
    expect(repo.get().defaultTerminalProfileId).toBe(1);
  });
});
