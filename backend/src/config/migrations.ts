import type { DatabaseSync } from "node:sqlite";

const SHELL_VALUES = [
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
] as const;

/**
 * Additive-only schema migrations, safe to re-run: every statement is
 * `CREATE TABLE IF NOT EXISTS`, and the one change to an existing Phase 1
 * table is a guarded `ALTER TABLE` (data-model.md "app_configuration").
 */
export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_configuration (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sidebar_collapsed INTEGER NOT NULL DEFAULT 0,
      bottom_panel_size INTEGER NOT NULL DEFAULT 240 CHECK (bottom_panel_size >= 0),
      updated_at TEXT NOT NULL
    )
  `);

  // SQLite allows a REFERENCES clause naming a table that doesn't exist yet
  // at CREATE TABLE time (enforcement only happens once `foreign_keys = ON`
  // is set below, by which point both tables exist) — so environment_profiles
  // can reference the not-yet-created `projects` table here, and `projects`
  // can reference the already-created `environment_profiles` table next,
  // resolving the two tables' circular reference in either creation order.
  db.exec(`
    CREATE TABLE IF NOT EXISTS environment_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('development','testing','staging','production','custom')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (project_id, name)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      repository_path TEXT,
      git_remote_url TEXT,
      default_branch TEXT,
      project_type TEXT,
      language TEXT,
      framework TEXT,
      working_directory TEXT,
      default_port INTEGER CHECK (default_port IS NULL OR (default_port BETWEEN 1 AND 65535)),
      default_environment_profile_id INTEGER REFERENCES environment_profiles(id) ON DELETE SET NULL,
      default_build_command TEXT,
      default_run_command TEXT,
      icon TEXT,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS project_tags (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      PRIMARY KEY (project_id, tag)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS environment_variables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL CHECK (scope IN ('profile','project_default')),
      profile_id INTEGER REFERENCES environment_profiles(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      is_required INTEGER NOT NULL DEFAULT 0,
      is_secret INTEGER NOT NULL DEFAULT 0,
      UNIQUE (scope, profile_id, project_id, key),
      CHECK (
        (scope = 'profile' AND profile_id IS NOT NULL AND project_id IS NULL)
        OR
        (scope = 'project_default' AND project_id IS NOT NULL AND profile_id IS NULL)
      )
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS terminal_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      shell TEXT NOT NULL CHECK (shell IN (${SHELL_VALUES.map((s) => `'${s}'`).join(",")})),
      executable TEXT,
      arguments_json TEXT NOT NULL DEFAULT '[]',
      working_directory TEXT,
      env_vars_json TEXT NOT NULL DEFAULT '{}',
      startup_command TEXT,
      font_family TEXT,
      font_size INTEGER,
      theme TEXT,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  addColumnIfMissing(db, "app_configuration", "default_terminal_profile_id", (table) =>
    `ALTER TABLE ${table} ADD COLUMN default_terminal_profile_id INTEGER REFERENCES terminal_profiles(id) ON DELETE SET NULL`,
  );

  db.exec("PRAGMA foreign_keys = ON");
}

function addColumnIfMissing(
  db: DatabaseSync,
  table: string,
  column: string,
  buildAlterStatement: (table: string) => string,
): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const exists = columns.some((c) => c.name === column);
  if (!exists) {
    db.exec(buildAlterStatement(table));
  }
}
