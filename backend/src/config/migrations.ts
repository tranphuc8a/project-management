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

export const ACTION_CATEGORIES = [
  "build",
  "clean",
  "compile",
  "package",
  "run",
  "stop",
  "restart",
  "test",
  "checkstyle",
  "lint",
  "format",
  "docker-build",
  "docker-start",
  "docker-stop",
  "custom",
] as const;

export const EXECUTION_STATES = [
  "pending",
  "queued",
  "starting",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "timed_out",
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

  db.exec(`
    CREATE TABLE IF NOT EXISTS actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT NOT NULL CHECK (category IN (${ACTION_CATEGORIES.map((c) => `'${c}'`).join(",")})),
      command TEXT NOT NULL,
      arguments_json TEXT NOT NULL DEFAULT '[]',
      working_directory TEXT,
      environment_profile_id INTEGER REFERENCES environment_profiles(id) ON DELETE SET NULL,
      env_overrides_json TEXT NOT NULL DEFAULT '{}',
      timeout_ms INTEGER CHECK (timeout_ms IS NULL OR timeout_ms > 0),
      allow_concurrent INTEGER NOT NULL DEFAULT 1,
      pre_action_ids_json TEXT NOT NULL DEFAULT '[]',
      post_action_ids_json TEXT NOT NULL DEFAULT '[]',
      success_exit_codes_json TEXT NOT NULL DEFAULT '[0]',
      retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
      retry_delay_ms INTEGER NOT NULL DEFAULT 0 CHECK (retry_delay_ms >= 0),
      requires_confirmation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (project_id, name)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS executions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action_id INTEGER NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
      parent_execution_id INTEGER REFERENCES executions(id) ON DELETE CASCADE,
      retry_of_execution_id INTEGER REFERENCES executions(id) ON DELETE SET NULL,
      attempt_number INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL CHECK (state IN (${EXECUTION_STATES.map((s) => `'${s}'`).join(",")})),
      pid INTEGER,
      exit_code INTEGER,
      queued_at TEXT,
      started_at TEXT,
      ended_at TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_output (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_id INTEGER NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      stream TEXT NOT NULL CHECK (stream IN ('stdout','stderr')),
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (execution_id, seq)
    )
  `);

  db.exec("CREATE INDEX IF NOT EXISTS idx_executions_action ON executions(action_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_executions_state ON executions(state)");

  addColumnIfMissing(db, "app_configuration", "max_concurrent_executions", (table) =>
    `ALTER TABLE ${table} ADD COLUMN max_concurrent_executions INTEGER NOT NULL DEFAULT 4`,
  );

  // Phase 4 (specs/004-process-port-git/data-model.md): the identity of an
  // execution's own process, kept after it ends — unlike `pid`, which is live-only.
  addColumnIfMissing(db, "executions", "process_pid", (table) => `ALTER TABLE ${table} ADD COLUMN process_pid INTEGER`);
  addColumnIfMissing(db, "executions", "process_started_at", (table) =>
    `ALTER TABLE ${table} ADD COLUMN process_started_at TEXT`,
  );
  addColumnIfMissing(db, "executions", "orphan_check", (table) =>
    `ALTER TABLE ${table} ADD COLUMN orphan_check INTEGER NOT NULL DEFAULT 0`,
  );
  db.exec("CREATE INDEX IF NOT EXISTS idx_executions_orphan_check ON executions(orphan_check)");
  addColumnIfMissing(db, "actions", "expected_ports_json", (table) =>
    `ALTER TABLE ${table} ADD COLUMN expected_ports_json TEXT NOT NULL DEFAULT '[]'`,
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
