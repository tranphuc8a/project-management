import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initializeDatabase } from "../../src/config/database.js";
import type { FsHost } from "../../src/host/types.js";

describe("initializeDatabase", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwp-database-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function fsHost(): FsHost {
    return { resolveConfigDir: () => dir };
  }

  it("opens and migrates a fresh database file", () => {
    const db = initializeDatabase(fsHost());
    const row = db.prepare("SELECT COUNT(*) as count FROM projects").get() as { count: number };
    expect(row.count).toBe(0);
    db.close();
  });

  it("falls back to an in-memory database instead of crashing on a corrupted file", () => {
    const dbPath = path.join(dir, "app.db");
    fs.writeFileSync(dbPath, "not a sqlite file");

    let db: ReturnType<typeof initializeDatabase> | undefined;
    expect(() => {
      db = initializeDatabase(fsHost());
    }).not.toThrow();
    const row = db!.prepare("SELECT COUNT(*) as count FROM projects").get() as { count: number };
    expect(row.count).toBe(0);
    db!.close();
  });
});
