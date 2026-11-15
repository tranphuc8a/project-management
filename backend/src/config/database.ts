import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FsHost } from "../host/types.js";
import { runMigrations } from "./migrations.js";

/**
 * Opens and migrates the single shared `node:sqlite` handle every repository
 * in this backend reads/writes through (Phase 2 onward — Phase 1 had only
 * one repository, so open+migrate used to live inline in ConfigRepository).
 *
 * A missing, empty, or corrupt SQLite file must never prevent the app from
 * starting (Phase 1 data-model.md Recovery behavior). node:sqlite only
 * detects a corrupt file once a statement actually runs against it, not on
 * construction, so both the open and the first migration attempt are
 * covered by the same fallback here.
 */
export function initializeDatabase(fsHost: FsHost, dbFileName = "app.db"): DatabaseSync {
  // DWP_DATA_DIR gives a separate instance its own data — the end-to-end tests
  // use it so they never read or write a developer's real projects and settings.
  const configDir = process.env.DWP_DATA_DIR || fsHost.resolveConfigDir();
  fs.mkdirSync(configDir, { recursive: true });
  const dbPath = path.join(configDir, dbFileName);

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath);
    runMigrations(db);
    return db;
  } catch {
    try {
      db?.close();
    } catch {
      // already unusable; nothing to release
    }
    const fallback = new DatabaseSync(":memory:");
    runMigrations(fallback);
    return fallback;
  }
}
