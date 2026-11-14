import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigRepository, ValidationError } from "../../src/config/repository.js";
import type { FsHost } from "../../src/host/types.js";

function tempFsHost(): { fsHost: FsHost; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-config-"));
  return { fsHost: { resolveConfigDir: () => dir }, dir };
}

describe("ConfigRepository", () => {
  let dir: string;

  beforeEach(() => {
    ({ dir } = tempFsHost());
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("creates and returns default values when no row exists yet", () => {
    const repo = new ConfigRepository({ resolveConfigDir: () => dir });
    const config = repo.get();
    expect(config.sidebarCollapsed).toBe(false);
    expect(config.bottomPanelSize).toBe(240);
    repo.close();
  });

  it("rejects a negative bottomPanelSize and leaves the stored row unchanged", () => {
    const repo = new ConfigRepository({ resolveConfigDir: () => dir });
    const before = repo.get();
    expect(() => repo.update({ bottomPanelSize: -1 })).toThrow(ValidationError);
    expect(repo.get()).toEqual(before);
    repo.close();
  });

  it("falls back to an in-memory default instead of crashing on a corrupted db file", () => {
    const dbPath = path.join(dir, "app.db");
    fs.writeFileSync(dbPath, "not a sqlite file");

    let repo: ConfigRepository | undefined;
    expect(() => {
      repo = new ConfigRepository({ resolveConfigDir: () => dir });
    }).not.toThrow();
    expect(repo!.get().bottomPanelSize).toBe(240);
    repo!.close();
  });
});
